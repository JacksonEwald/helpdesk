// The pretend server: users, services, processes, the journal, and what's listening.
import { Disk, ROOT, type Cred, type Inode } from './fs.ts';
import type { Database } from './db.ts';

export interface User { name: string; uid: number; home: string; shell: string; groups: string[]; gecos: string }
export interface JournalLine { t: number; unit: string; ident: string; pid: number; msg: string; bad?: boolean }
export interface Proc { pid: number; ppid: number; user: string; cmd: string; cpu: number; rss: number; since: number; unit?: string }
export interface Port { port: number; addr: string; name: string }

export interface Service {
  name: string; desc: string; user: string; enabled: boolean;
  active: 'active' | 'inactive' | 'failed'; pid: number; since: number; code: number;
  cmd: string; rss: number; cpu: number; children?: { cmd: string; user?: string; rss: number }[];
  /** Try to start. Return null if it's running, or why it couldn't. Write log lines with m.log. */
  up(m: Machine, s: Service): string | null;
  down?(m: Machine, s: Service): void;
  reload?(m: Machine, s: Service): string | null;
  tick?(m: Machine, s: Service, dt: number): void;
  ports?(s: Service): Port[];
  /** What the running program remembers from when it started (its settings). */
  mem: Record<string, any>;
}
export type ServiceSpec = Pick<Service, 'name' | 'desc' | 'user' | 'cmd' | 'rss' | 'up'> & Partial<Service>;

export interface Response { status: number; body: string; headers: Record<string, string>; page?: any }
export interface Request { method: string; path: string; host: string; port: number; form?: Record<string, string>; agent?: string }

export const DAY = 86400e3, HOUR = 3600e3, MIN = 60e3;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const two = (n: number) => String(n).padStart(2, '0');
export const fmt = {
  ymd: (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; },
  hms: (t: number) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; },
  syslog: (t: number) => { const d = new Date(t); return `${MON[d.getMonth()]} ${two(d.getDate())} ${fmt.hms(t)}`; },
  mon: (t: number) => MON[new Date(t).getMonth()],
  wd: (t: number) => WD[new Date(t).getDay()],
  clf: (t: number) => { const d = new Date(t); return `${two(d.getDate())}/${MON[d.getMonth()]}/${d.getFullYear()}:${fmt.hms(t)} +0000`; },
};
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}min ${s % 60}s ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}min ago`;
  const d = Math.floor(s / 86400);
  return `${d} day${d > 1 ? 's' : ''} ago`;
}

export class Machine {
  hostname: string; ip: string;
  now: () => number;
  boot: number;
  disk: Disk;
  users = new Map<string, User>();
  services = new Map<string, Service>();
  journal: JournalLine[] = [];
  db: Database | null = null;
  /** Answers a web request from the state of this machine. Set by the company. */
  web: (m: Machine, r: Request) => Response | null = () => null;
  memory = 2 * 1024 ** 3;
  private nextPid = 1200;

  constructor(o: { hostname: string; ip: string; capacity: number; now?: () => number; upFor?: number }) {
    this.hostname = o.hostname; this.ip = o.ip;
    this.now = o.now ?? (() => Date.now());
    this.boot = this.now() - (o.upFor ?? 9 * DAY);
    this.disk = new Disk(o.capacity, this.now);
  }
  pid(): number { this.nextPid += 1 + (this.nextPid * 7) % 13; return this.nextPid; }
  user(name: string, uid: number, o: { home?: string; shell?: string; groups?: string[]; gecos?: string } = {}) {
    this.users.set(name, { name, uid, home: o.home ?? '/home/' + name, shell: o.shell ?? '/usr/sbin/nologin', groups: [name, ...(o.groups ?? [])], gecos: o.gecos ?? '' });
  }
  cred(name: string): Cred { const u = this.users.get(name); return name === 'root' ? ROOT : { user: name, groups: u?.groups ?? [name] }; }
  groups(): Map<string, { gid: number; members: string[] }> {
    const g = new Map<string, { gid: number; members: string[] }>();
    for (const u of this.users.values()) g.set(u.name, { gid: u.uid, members: [] });
    let extra = 4;
    for (const u of this.users.values()) for (const x of u.groups.slice(1)) {
      if (!g.has(x)) g.set(x, { gid: x === 'sudo' ? 27 : extra++, members: [] });
      g.get(x)!.members.push(u.name);
    }
    return g;
  }
  log(unit: string, ident: string, msg: string, o: { t?: number; pid?: number; bad?: boolean } = {}) {
    this.journal.push({ t: o.t ?? this.now(), unit, ident, pid: o.pid ?? (ident === 'systemd' ? 1 : this.services.get(unit)?.pid || 1), msg, bad: o.bad });
    if (this.journal.length > 4000) this.journal.splice(0, 1000);
  }

  // ---- services
  add(spec: ServiceSpec): Service {
    const s: Service = { enabled: true, active: 'inactive', pid: 0, since: this.boot, code: 0, cpu: 0.1, mem: {}, ...spec };
    this.services.set(s.name, s);
    return s;
  }
  isUp(name: string): boolean { return this.services.get(name)?.active === 'active'; }
  start(name: string, o: { t?: number; quiet?: boolean } = {}): string | null {
    const s = this.services.get(name)!;
    if (s.active === 'active') return null;
    const t = o.t ?? this.now();
    const say = (msg: string, bad = false) => { if (!o.quiet) this.log(name, 'systemd', msg, { t, bad }); };
    say(`Starting ${s.name}.service - ${s.desc}...`);
    s.pid = this.pid(); s.mem = {};
    let why = s.up(this, s);
    for (const p of why ? [] : s.ports?.(s) ?? []) {
      const other = this.listening().find(q => q.port === p.port && q.name !== s.name);
      if (other) { why = 'port'; this.log(name, s.cmd.split(/[\s:]/)[0].split('/').pop()!, `bind() to ${p.addr}:${p.port} failed (98: Address already in use)`, { t, bad: true }); }
    }
    s.since = t;
    if (why) {
      s.code = 1; s.active = 'failed'; this.release(s);
      say(`${name}.service: Main process exited, code=exited, status=1/FAILURE`);
      say(`${name}.service: Failed with result 'exit-code'.`, true);
      say(`Failed to start ${name}.service - ${s.desc}.`, true);
      return why;
    }
    s.active = 'active'; s.code = 0;
    say(`Started ${name}.service - ${s.desc}.`);
    return null;
  }
  stop(name: string, how: 'stop' | 'kill' = 'stop') {
    const s = this.services.get(name)!;
    if (s.active === 'failed') { if (how === 'stop') s.active = 'inactive'; return; }
    if (s.active !== 'active') return;
    if (how === 'stop') this.log(name, 'systemd', `Stopping ${name}.service - ${s.desc}...`);
    s.down?.(this, s); this.release(s);
    s.since = this.now();
    if (how === 'kill') {
      s.active = 'failed'; s.code = 9;
      this.log(name, 'systemd', `${name}.service: Main process exited, code=killed, status=9/KILL`);
      this.log(name, 'systemd', `${name}.service: Failed with result 'signal'.`, { bad: true });
    } else {
      s.active = 'inactive';
      this.log(name, 'systemd', `${name}.service: Deactivated successfully.`);
      this.log(name, 'systemd', `Stopped ${name}.service - ${s.desc}.`);
    }
  }
  /** Turn it off and on again. Only enabled services start by themselves. A power cut skips the tidy shutdown. */
  reboot(o: { t?: number; powerCut?: boolean } = {}) {
    const t = o.t ?? this.now();
    if (!o.powerCut) this.log('systemd', 'systemd', 'Stopping all services for a reboot.', { t });
    for (const s of this.services.values()) { s.down?.(this, s); this.release(s); if (s.active === 'active' || s.active === 'failed') { s.active = 'inactive'; s.since = t; } }
    this.disk.held.clear();
    this.boot = t;
    this.log('kernel', 'kernel', `Linux version 6.8.0-50-generic, booting ${this.hostname}`, { t, pid: 0 });
    for (const s of this.services.values()) if (s.enabled) this.start(s.name, { t: t + 4000 });
  }
  private release(s: Service) { for (const [k, h] of this.disk.held) if (h.pid === s.pid) this.disk.held.delete(k); }
  /** A running service opens a log file and keeps it open. */
  open(s: Service, path: string, mode = 0o640, own?: string): Inode {
    let n: Inode;
    if (this.disk.exists(path)) n = this.disk.write(path, '', this.cred(s.user), true);
    else {
      n = this.disk.write(path, '', this.cred(s.user));
      n.mode = mode; if (own) [n.owner, n.group] = own.split(':');
    }
    this.disk.held.set(s.name + ':' + path, { node: n, pid: s.pid, path });
    return n;
  }
  /** Add a line to a log file a service has open. If the disk is full the line is simply lost. */
  append(s: Service, path: string, line: string): boolean {
    const h = this.disk.held.get(s.name + ':' + path);
    if (!h) return false;
    try { this.disk.put(h.node, line + '\n', true); } catch { return false; }
    if (h.node.content.length > 400_000) { const cut = h.node.content.indexOf('\n', 100_000) + 1; h.node.bulk += cut; h.node.content = h.node.content.slice(cut); }
    return true;
  }
  listening(): Port[] {
    const out: Port[] = [];
    for (const s of this.services.values()) if (s.active === 'active') out.push(...(s.ports?.(s) ?? []).map(p => ({ ...p, name: s.name })));
    return out.sort((a, b) => a.port - b.port);
  }
  procs(): Proc[] {
    const out: Proc[] = [
      { pid: 1, ppid: 0, user: 'root', cmd: '/sbin/init', cpu: 0, rss: 12800, since: this.boot },
      { pid: 2, ppid: 0, user: 'root', cmd: '[kthreadd]', cpu: 0, rss: 0, since: this.boot },
    ];
    for (const s of this.services.values()) if (s.active === 'active') {
      out.push({ pid: s.pid, ppid: 1, user: s.children?.some(c => c.user) ? 'root' : s.user, cmd: s.cmd, cpu: s.cpu, rss: s.rss, since: s.since, unit: s.name });
      (s.children ?? []).forEach((c, i) => out.push({ pid: s.pid + i + 1, ppid: s.pid, user: c.user ?? s.user, cmd: c.cmd, cpu: 0, rss: c.rss, since: s.since, unit: s.name }));
    }
    return out.sort((a, b) => a.pid - b.pid);
  }
  request(r: Partial<Request> & { path: string }): Response | null {
    return this.web(this, { method: 'GET', host: this.hostname, port: 80, ...r });
  }
  /** Time passes: running programs do their work. */
  tick(dt: number) { for (const s of this.services.values()) if (s.active === 'active') s.tick?.(this, s, dt); }
}
