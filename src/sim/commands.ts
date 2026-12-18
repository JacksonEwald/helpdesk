// Every command the game has. Output is kept the same as the real tools wherever the game uses them.
import { basename, bytes, dirname, FsError, GZ, normalize, type Inode } from './fs.ts';
import { ago, DAY, fmt, HOUR, MIN, two, type JournalLine, type Machine, type Service } from './machine.ts';
import { globRe, type Ctx } from './shell.ts';
import { nginxConfig } from './nginx.ts';
import { formatResult } from './db.ts';

export interface Command { run(c: Ctx): number | void; builtin?: boolean; group: string; what: string; eg?: [string, string][] }
export const commands: Record<string, Command> = {};
const G = { look: 'Look around', read: 'Read and search', change: 'Change files', who: 'People and permissions', sys: 'Services and health', net: 'Network and web', data: 'Databases and backups', shell: 'The shell' };
function add(names: string, group: string, what: string, run: Command['run'], eg?: Command['eg'], builtin = false) {
  for (const n of names.split(' ')) commands[n] = { run, group, what, eg, builtin };
}
/** Real tools people will try. The game says it doesn't have them instead of pretending they don't exist. */
export const REAL_BUT_MISSING = new Set(('apt apt-get dpkg snap yum dnf docker docker-compose podman kubectl git make gcc python python3 perl ruby node npm vi vim emacs ed ssh scp rsync sftp wget telnet nc ncat nmap tcpdump dig nslookup host traceroute mtr ip ifconfig route iptables ufw fail2ban-client htop btop atop iotop iostat vmstat sar strace gdb screen tmux watch tar zip unzip bzip2 xz xargs tr paste split comm join diff patch md5sum sha256sum base64 openssl mount umount lsblk fdisk mkfs fsck parted swapon dd sync poweroff halt init service chkconfig update-rc.d useradd usermod userdel adduser passwd chage visudo groupadd hostnamectl timedatectl loginctl at batch logrotate certbot mysql redis-cli mongo jq yq less.sh bash sh zsh fish nohup bg fg jobs source alias sleep time yes seq printf read test locate updatedb dmesg lsmod modprobe sysctl w last lastlog finger mail jobs apache2ctl ncdu free.sh').split(' '));

class Stop extends Error { code: number; constructor(msg: string, code = 1) { super(msg); this.code = code; } }
interface Opts { has(f: string): boolean; val(f: string): string | undefined; rest: string[] }
/** flags: letters that stand alone. vals: letters that take a value. Long names map to a letter. */
function opts(c: Ctx, name: string, flags: string, vals = '', long: Record<string, string> = {}): Opts {
  const f = new Set<string>(), v = new Map<string, string>(), rest: string[] = [];
  const nope = (o: string) => new Stop(`${name}: option ${o} isn't in the game (try: man ${name})\n`, 2);
  for (let i = 0; i < c.args.length; i++) {
    const a = c.args[i];
    if (a === '--') { rest.push(...c.args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split(/=(.*)/s), s = long[k];
      if (!s) throw nope(a);
      if (vals.includes(s)) v.set(s, inline ?? c.args[++i] ?? ''); else f.add(s);
    } else if (a.length > 1 && a[0] === '-') {
      for (let j = 1; j < a.length; j++) {
        if (vals.includes(a[j])) { const x = a.slice(j + 1) || c.args[++i]; if (x === undefined) throw new Stop(`${name}: option requires an argument -- '${a[j]}'\n`, 2); v.set(a[j], x); break; }
        if (!flags.includes(a[j])) throw nope('-' + a[j]);
        f.add(a[j]);
      }
    } else rest.push(a);
  }
  return { has: x => f.has(x), val: x => v.get(x), rest };
}
const wrap = (run: Command['run']): Command['run'] => c => { try { return run(c); } catch (e) { if (e instanceof Stop) { c.err(e.message); return e.code; } throw e; } };
const C = { dir: '\x1b[1;34m', link: '\x1b[1;36m', exe: '\x1b[1;32m', gz: '\x1b[1;31m', hit: '\x1b[1;31m', file: '\x1b[35m', ok: '\x1b[1;32m', bad: '\x1b[1;31m', dim: '\x1b[2m', b: '\x1b[1m', x: '\x1b[0m' };
const human = (n: number, unit = 1) => {
  n *= unit; if (n < 1024) return String(n);
  const u = 'KMGT'; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3);
  const r = n < 10 ? Math.ceil(n * 10 - 1e-9) / 10 : Math.ceil(n - 1e-9);
  return (r < 10 ? r.toFixed(1) : String(Math.ceil(r))) + u[i];
};
export function modeText(n: Inode): string {
  const b = (s: number) => ((n.mode >> s) & 4 ? 'r' : '-') + ((n.mode >> s) & 2 ? 'w' : '-') + ((n.mode >> s) & 1 ? 'x' : '-');
  let o = b(0); if (n.mode & 0o1000) o = o.slice(0, 2) + (o[2] === 'x' ? 't' : 'T');
  return (n.kind === 'dir' ? 'd' : n.kind === 'link' ? 'l' : '-') + b(6) + b(3) + o;
}
const lines = (s: string) => { const l = s.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
const showBin = (s: string) => (s.startsWith(GZ) ? '\x1f\ufffd\b\ufffd (packed data, not text: try zcat)\n' : s.startsWith('\x7fELF') ? '\x7fELF (a program, not text)\n' : s);
/** Read each named file (or what was piped in). */
function inputs(c: Ctx, name: string, files: string[], each: (text: string, file: string, n: Inode | null) => void): number {
  if (!files.length) { if (c.stdin === null) throw new Stop(`${name}: give it a file name (the game can't read what you type after a command)\n`); each(c.stdin, '', null); return 0; }
  let bad = 0;
  for (const f of files) {
    if (f === '-' && c.stdin !== null) { each(c.stdin, '-', null); continue; }
    try { const p = c.path(f); each(c.m.disk.read(p, c.cred), f, c.m.disk.node(p, c.cred)); }
    catch (e) { if (!(e instanceof FsError)) throw e; bad = 1; c.err(name === 'head' || name === 'tail' ? `${name}: cannot open '${f}' for reading: ${e.message}\n` : `${name}: ${f}: ${e.message}\n`); }
  }
  return bad;
}
const tooBig = (c: Ctx, n: Inode | null, f: string) => { if (n?.bulk) c.out(`${C.dim}[game: ${f} is ${human(c.m.disk.size(n))}. Only the end is shown.]${C.x}\n`); };

// ---------------------------------------------------------------- look around
add('ls ll', G.look, 'list files in a folder', c => {
  const o = opts(c, 'ls', 'lahtrRSd1AF', '', { all: 'a', human: 'h', 'human-readable': 'h', recursive: 'R', reverse: 'r' });
  const d = c.m.disk, long = o.has('l'), all = o.has('a') || o.has('A'); let code = 0;
  const paint = (n: string, x: Inode) => { const k = x.kind === 'dir' ? C.dir : x.kind === 'link' ? C.link : x.mode & 0o111 ? C.exe : /\.gz$/.test(n) ? C.gz : ''; return c.tty && k ? k + n + C.x : n; };
  const show = (list: [string, Inode][], total: boolean) => {
    if (o.has('S')) list = [...list].sort((a, b) => d.size(b[1]) - d.size(a[1])); else if (o.has('t')) list = [...list].sort((a, b) => b[1].mtime - a[1].mtime);
    if (o.has('r')) list = [...list].reverse();
    if (!long) {
      if (!list.length) return;
      if (!c.tty || o.has('1')) { for (const [n, x] of list) c.out(paint(n, x) + '\n'); return; }
      const w = Math.max(...list.map(x => x[0].length)) + 2, per = Math.max(1, Math.floor((Number(c.sh.env.COLUMNS) || 80) / w)), rows = Math.ceil(list.length / per);
      for (let r = 0; r < rows; r++) { let s = ''; for (let i = r; i < list.length; i += rows) s += paint(...list[i]) + (i + rows < list.length ? ' '.repeat(w - list[i][0].length) : ''); c.out(s + '\n'); }
      return;
    }
    if (total) { const t = list.reduce((a, [, x]) => a + (x.kind === 'dir' ? 4096 : d.blocks(x)), 0); c.out(`total ${o.has('h') ? human(t) : t / 1024}\n`); }
    const rows = list.map(([n, x]) => {
      const t = new Date(x.mtime), old = c.m.now() - x.mtime > 182 * DAY;
      return [modeText(x), String(x.kind === 'dir' ? 2 + [...x.kids.values()].filter(k => k.kind === 'dir').length : 1), x.owner, x.group, o.has('h') ? human(d.size(x)) : String(d.size(x)),
        `${fmt.mon(x.mtime)} ${String(t.getDate()).padStart(2)} ${old ? ' ' + t.getFullYear() : `${two(t.getHours())}:${two(t.getMinutes())}`}`, paint(n, x) + (x.kind === 'link' ? ` -> ${x.target}` : '')];
    });
    const w = [0, 1, 2, 3, 4].map(i => Math.max(...rows.map(r => r[i].length)));
    for (const r of rows) c.out(`${r[0]} ${r[1].padStart(w[1])} ${r[2].padEnd(w[2])} ${r[3].padEnd(w[3])} ${r[4].padStart(w[4])} ${r[5]} ${r[6]}\n`);
  };
  const what = o.rest.length ? o.rest : ['.'], files: [string, Inode][] = [], dirs: string[] = [];
  for (const p of what) {
    try { const n = d.node(c.path(p), c.cred, !long || p.endsWith('/')); if (n.kind === 'dir' && !o.has('d')) dirs.push(p); else files.push([p, n]); }
    catch (e) { code = 2; c.err(`ls: cannot access '${p}': ${(e as Error).message}\n`); }
  }
  if (files.length) show(files, false);
  let first = !files.length;
  const dir = (p: string) => {
    let list: [string, Inode][];
    try { list = d.list(c.path(p), c.cred); } catch (e) { code = 2; c.err(`ls: cannot open directory '${p}': ${(e as Error).message}\n`); return; }
    if (!first) c.out('\n'); first = false;
    if (what.length > 1 || o.has('R')) c.out(`${p}:\n`);
    const me = d.node(c.path(p)), up = d.node(dirname(c.path(p)));
    show([...(o.has('a') ? [['.', me], ['..', up]] as [string, Inode][] : []), ...list.filter(([n]) => all || !n.startsWith('.'))], long);
    if (o.has('R')) for (const [n, x] of list) if (x.kind === 'dir' && (all || !n.startsWith('.'))) dir(p.replace(/\/$/, '') + '/' + n);
  };
  dirs.sort().forEach(dir);
  return code;
}, [['ls -l /var/log', 'list with owner, permissions, size and date'], ['ls -la', 'include hidden files (names that start with a dot)'], ['ls -lhS', 'biggest first, sizes you can read'], ['ls -lt', 'newest first']]);
{ const ls = commands.ll.run; commands.ll = { ...commands.ll, builtin: true, what: 'short for ls -l', run: c => ls({ ...c, args: ['-l', ...c.args] }) }; }
add('cd', G.look, 'go to a folder', c => {
  const to = c.args[0] === '-' ? c.sh.env.OLDPWD ?? c.sh.cwd : c.args[0] ?? c.sh.env.HOME, p = c.path(to);
  try { const n = c.m.disk.node(p, c.cred); if (n.kind !== 'dir') throw new FsError('ENOTDIR'); if (!c.m.disk.can(n, c.cred, 1)) throw new FsError('EACCES'); }
  catch (e) { c.err(`-bash: cd: ${to}: ${(e as Error).message}\n`); return 1; }
  c.sh.env.OLDPWD = c.sh.cwd; c.sh.cwd = c.sh.env.PWD = p; if (c.args[0] === '-') c.out(p + '\n');
}, [['cd /var/log', 'go there'], ['cd ..', 'up one folder'], ['cd', 'home'], ['cd -', 'back to where you just were']], true);
add('pwd', G.look, 'say which folder you are in', c => c.out(c.sh.cwd + '\n'), [], true);
add('find', G.look, 'search for files by name, size, age or owner', c => {
  const d = c.m.disk, paths: string[] = []; let i = 0, max = Infinity, code = 0; const tests: ((p: string, n: Inode) => boolean)[] = [];
  while (i < c.args.length && !c.args[i].startsWith('-')) paths.push(c.args[i++]);
  let del = false, ls = false;
  for (; i < c.args.length; i++) {
    const a = c.args[i], v = () => { const x = c.args[++i]; if (x === undefined) throw new Stop(`find: missing argument to '${a}'\n`); return x; };
    const num = (s: string, f: (n: number) => number): ((n: number) => boolean) => { const k = parseInt(s.replace(/^[+-]/, ''), 10); if (isNaN(k)) throw new Stop(`find: invalid argument '${s}' to '${a}'\n`); return s[0] === '+' ? n => f(n) > k : s[0] === '-' ? n => f(n) < k : n => f(n) === k; };
    if (a === '-name' || a === '-iname') { const g = v(), re = a === '-name' ? globRe(g) : new RegExp(globRe(g).source, 'is'); tests.push(p => re.test(basename(p))); }
    else if (a === '-type') { const t = v(), k = { f: 'file', d: 'dir', l: 'link' }[t]; if (!k) throw new Stop(`find: Unknown argument to -type: ${t}\n`); tests.push((_, n) => n.kind === k); }
    else if (a === '-size') { const s = v(), u = ({ c: 1, k: 1024, M: 1024 ** 2, G: 1024 ** 3 } as Record<string, number>)[s.slice(-1)] ?? 512; const t = num(s, n => Math.ceil(n / u)); tests.push((_, n) => t(d.size(n))); }
    else if (a === '-mtime') { const t = num(v(), n => Math.floor(n / DAY)); tests.push((_, n) => t(c.m.now() - n.mtime)); }
    else if (a === '-mmin') { const t = num(v(), n => Math.ceil(n / MIN)); tests.push((_, n) => t(c.m.now() - n.mtime)); }
    else if (a === '-user') { const u = v(); tests.push((_, n) => n.owner === u); }
    else if (a === '-maxdepth') max = Number(v());
    else if (a === '-empty') tests.push((_, n) => (n.kind === 'dir' ? !n.kids.size : d.size(n) === 0));
    else if (a === '-delete') del = true; else if (a === '-ls') ls = true; else if (a === '-print' || a === '-xdev' || a === '-mount') { /* the normal thing */ }
    else throw new Stop(`find: ${a} isn't in the game (try: man find)\n`);
  }
  const go = (p: string, n: Inode, depth: number) => {
    const hit = () => { if (!tests.every(t => t(p, n))) return; if (del) { try { d.unlink(c.path(p), c.cred); } catch (e) { code = 1; c.err(`find: cannot delete '${p}': ${(e as Error).message}\n`); } } else c.out(ls ? `${modeText(n)} ${n.owner} ${n.group} ${String(d.size(n)).padStart(12)} ${p}\n` : p + '\n'); };
    if (!del) hit();
    if (n.kind === 'dir' && depth < max) {
      if (!d.can(n, c.cred, 4) || !d.can(n, c.cred, 1)) { code = 1; c.err(`find: '${p}': Permission denied\n`); }
      else for (const [k, x] of [...n.kids]) go(p.replace(/\/$/, '') + '/' + k, x, depth + 1);
    }
    if (del) hit();
  };
  for (const p of paths.length ? paths : ['.']) { try { go(p, d.node(c.path(p), c.cred, false), 0); } catch (e) { if (!(e instanceof FsError)) throw e; code = 1; c.err(`find: '${p}': ${e.message}\n`); } }
  return code;
}, [['find /var -size +100M', 'files over 100 MB'], ["find /etc -name '*.conf'", 'by name'], ['find /etc -mtime -2 -type f', 'files changed in the last 2 days'], ['find / -user shop 2>/dev/null', 'owned by shop, hiding the errors']]);
add('stat', G.look, 'everything about one file', c => {
  for (const f of c.args) { const n = c.m.disk.node(c.path(f), c.cred, false); c.out(`  File: ${f}${n.kind === 'link' ? ` -> ${n.target}` : ''}\n  Size: ${c.m.disk.size(n)}\t${{ file: 'regular file', dir: 'directory', link: 'symbolic link' }[n.kind]}\nAccess: (${(n.mode & 0o7777).toString(8).padStart(4, '0')}/${modeText(n)})  Owner: ${n.owner}   Group: ${n.group}\nModify: ${fmt.ymd(n.mtime)} ${fmt.hms(n.mtime)}\n`); }
}, [['stat /etc/nginx/nginx.conf', 'see when it was last changed, and by whom it is owned']]);
add('file', G.look, 'what kind of file is this', c => { for (const f of c.args) { const n = c.m.disk.node(c.path(f), c.cred); const t = n.kind === 'dir' ? 'directory' : c.m.disk.read(c.path(f), c.cred); c.out(`${f}: ${t === 'directory' ? t : t === '' ? 'empty' : t.startsWith(GZ) ? 'gzip compressed data' : t.startsWith('\x7fELF') ? 'ELF 64-bit executable' : t.startsWith('#!') ? 'Bourne-Again shell script, ASCII text executable' : 'ASCII text'}\n`); } });
add('du', G.look, 'how much space folders use', c => {
  const o = opts(c, 'du', 'shacx', 'd', { 'max-depth': 'd', summarize: 's', 'human-readable': 'h', all: 'a', total: 'c' }), d = c.m.disk; let code = 0, sum = 0;
  const max = o.has('s') ? 0 : o.val('d') !== undefined ? Number(o.val('d')) : Infinity, f = (n: number) => (o.has('h') ? human(n) : String(n / 1024));
  const go = (p: string, n: Inode, depth: number): number => {
    let t = n.kind === 'dir' ? 4096 : d.blocks(n);
    if (n.kind === 'dir') {
      if (!d.can(n, c.cred, 4) || !d.can(n, c.cred, 1)) { code = 1; c.err(`du: cannot read directory '${p}': Permission denied\n`); }
      else for (const [k, x] of n.kids) t += go(p.replace(/\/$/, '') + '/' + k, x, depth + 1);
    }
    if (depth === 0 || (depth <= max && (n.kind === 'dir' || o.has('a')))) c.out(`${f(t)}\t${p}\n`);
    return t;
  };
  for (const p of o.rest.length ? o.rest : ['.']) { try { sum += go(p, d.node(c.path(p), c.cred, false), 0); } catch (e) { if (!(e instanceof FsError)) throw e; code = 1; c.err(`du: cannot access '${p}': ${e.message}\n`); } }
  if (o.has('c')) c.out(`${f(sum)}\ttotal\n`);
  return code;
}, [['sudo du -sh /var/*', 'the size of each thing in /var'], ['sudo du -h -d 1 / | sort -h', 'what is filling the disk, biggest last']]);
add('df', G.look, 'how full the disks are', c => {
  const o = opts(c, 'df', 'hTi'), d = c.m.disk, f = (n: number) => (o.has('h') ? human(n) : String(Math.ceil(n / 1024)));
  const row = (a: string, t: number, u: number, m: string) => [a, f(t), f(u), f(Math.max(0, t - u)), `${t ? Math.ceil((u / t) * 100) : 0}%`, m];
  const used = Math.min(d.capacity, d.used());
  const r = [row('/dev/vda1', d.capacity, used, '/'), row('tmpfs', c.m.memory / 2, 0, '/dev/shm'), row('tmpfs', c.m.memory / 10, 1048576, '/run')];
  const h = ['Filesystem', o.has('h') ? 'Size' : '1K-blocks', 'Used', o.has('h') ? 'Avail' : 'Available', 'Use%', 'Mounted on'], w = h.map((x, i) => Math.max(x.length, ...r.map(y => y[i].length)));
  for (const x of [h, ...r]) c.out(`${x[0].padEnd(w[0])} ${x.slice(1, 5).map((y, i) => y.padStart(w[i + 1])).join(' ')} ${x[5]}\n`);
}, [['df -h', 'in GB, easier to read']]);

// ---------------------------------------------------------------- read and search
add('cat', G.read, 'show a whole file', c => { const o = opts(c, 'cat', 'n'); let k = 0; return inputs(c, 'cat', o.rest, (t, f, n) => { if (c.tty) tooBig(c, n, f); t = c.tty ? showBin(t) : t; c.out(o.has('n') ? lines(t).map(l => `${String(++k).padStart(6)}\t${l}\n`).join('') : t); }); }, [['cat /etc/hosts', 'show it'], ['cat -n file', 'with line numbers']]);
add('less more', G.read, 'read a long file, page by page (q to leave)', c => {
  const o = opts(c, 'less', 'NSRFX'); let text = '', title = '';
  const r = inputs(c, 'less', o.rest, (t, f, n) => { text += (n?.bulk ? `[game: this file is ${human(c.m.disk.size(n))}. Only the end is here.]\n` : '') + showBin(t); title = f; });
  if (r) return r; if (c.tty) c.ask({ kind: 'pager', text, title }); else c.out(text);
}, [['less /var/log/syslog', 'arrow keys or space to move, / to search, q to leave']]);
const count = (c: Ctx, name: string) => { const a = c.args.map(x => (/^-\d+$/.test(x) ? ['-n', x.slice(1)] : [x])).flat(); return opts({ ...c, args: a }, name, 'fFq', 'n', { lines: 'n', follow: 'f' }); };
add('head', G.read, 'the first lines of a file', c => { const o = count(c, 'head'), n = Number(o.val('n') ?? 10); return inputs(c, 'head', o.rest, (t, f) => { if (o.rest.length > 1) c.out(`==> ${f} <==\n`); c.out(t.split('\n').slice(0, n).join('\n') + (lines(t).length > n || (t.endsWith('\n') && lines(t).length === n) ? '\n' : '')); }); }, [['head -n 20 file', 'the first 20 lines']]);
add('tail', G.read, 'the last lines of a file', c => {
  const o = count(c, 'tail'), v = o.val('n') ?? '10';
  const r = inputs(c, 'tail', o.rest, (t, f) => { if (o.rest.length > 1) c.out(`==> ${f} <==\n`); const l = lines(t); const pick = v[0] === '+' ? l.slice(Number(v.slice(1)) - 1) : Number(v) ? l.slice(-Number(v)) : []; c.out(pick.map(x => x + '\n').join('')); });
  if (!o.has('f') && !o.has('F')) return r;
  const p = c.path(o.rest[0] ?? ''), d = c.m.disk; if (r) return r;
  let node = d.node(p), seen = node.bulk + node.content.length;
  c.ask({ kind: 'follow', poll: () => { const now = node.bulk + node.content.length; if (now < seen) { seen = now; return `tail: ${o.rest[0]}: file truncated\n`; } const s = node.content.slice(Math.max(0, seen - node.bulk)); seen = now; return s; } });
}, [['tail -n 50 file', 'the last 50 lines'], ['tail -f file', 'watch new lines arrive (Ctrl+C to stop)']]);
add('grep zgrep', G.read, 'find lines that contain something', c => {
  const o = opts(c, 'grep', 'ivncrREFlwoHhsq', 'ABCem', { 'ignore-case': 'i', recursive: 'r', color: 'H', count: 'c' }), rest = [...o.rest], pat = o.val('e') ?? rest.shift();
  if (pat === undefined) throw new Stop('Usage: grep [OPTION]... PATTERNS [FILE]...\n', 2);
  let src = o.has('F') ? pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : o.has('E') ? pat : pat.replace(/\\([|+?(){}])|([|+?(){}])/g, (_, a, b) => a ?? '\\' + b);
  src = src.replace(/\[\[:digit:\]\]/g, '\\d').replace(/\[\[:space:\]\]/g, '\\s'); if (o.has('w')) src = `\\b(?:${src})\\b`;
  let re: RegExp; try { re = new RegExp(src, o.has('i') ? 'gi' : 'g'); } catch { throw new Stop(`grep: the game can't read that pattern: ${pat}\n`, 2); }
  const deep = o.has('r') || o.has('R'), d = c.m.disk; let found = 0, bad = 0; const files: string[] = [];
  const walk = (p: string, n: Inode) => { if (n.kind === 'dir') { try { for (const [k, x] of d.list(c.path(p), c.cred)) walk(p.replace(/\/$/, '') + '/' + k, x); } catch (e) { bad = 2; c.err(`grep: ${p}: ${(e as Error).message}\n`); } } else if (n.kind === 'file' && !n.content.startsWith('\x7fELF')) files.push(p); };
  if (deep) for (const p of rest.length ? rest : ['.']) { try { walk(p, d.node(c.path(p), c.cred)); } catch (e) { bad = 2; c.err(`grep: ${p}: ${(e as Error).message}\n`); } }
  else for (const p of rest) { let dir = false; try { dir = d.node(c.path(p), c.cred).kind === 'dir'; } catch { /* reported below */ } if (dir) { c.err(`grep: ${p}: Is a directory\n`); bad = 2; } else files.push(p); }
  if ((deep || rest.length) && !files.length) return bad || 1;
  const tag = (files.length > 1 || deep || o.has('H')) && !o.has('h') && files.length > 0, B = Number(o.val('B') ?? o.val('C') ?? 0), A = Number(o.val('A') ?? o.val('C') ?? 0), cap = Number(o.val('m') ?? Infinity);
  const col = (s: string, k: string) => (c.tty ? k + s + C.x : s);
  const r = inputs(c, 'grep', files, (t, f) => {
    const l = lines(t), hit: number[] = [];
    l.forEach((x, i) => { re.lastIndex = 0; if (re.test(x) !== o.has('v') && hit.length < cap) hit.push(i); });
    found += hit.length; if (o.has('q')) return;
    if (o.has('l')) { if (hit.length) c.out(col(f, C.file) + '\n'); return; }
    if (o.has('c')) { c.out((tag ? col(f, C.file) + ':' : '') + hit.length + '\n'); return; }
    const is = new Set(hit); let last = -1;
    const keep = new Set<number>(); for (const i of hit) for (let j = Math.max(0, i - B); j <= Math.min(l.length - 1, i + A); j++) keep.add(j);
    for (const i of [...keep].sort((a, b) => a - b)) {
      if ((A || B) && last >= 0 && i > last + 1) c.out('--\n'); last = i;
      const sep = is.has(i) ? ':' : '-', pre = (tag ? col(f, C.file) + sep : '') + (o.has('n') ? i + 1 + sep : '');
      if (o.has('o')) { for (const m of (l[i].match(re) ?? []).filter(Boolean)) c.out(pre + col(m, C.hit) + '\n'); continue; }
      c.out(pre + (c.tty && is.has(i) && !o.has('v') ? l[i].replace(re, m => (m ? C.hit + m + C.x : '')) : l[i]) + '\n');
    }
  });
  return r || bad ? 2 : found ? 0 : 1;
}, [['grep error app.log', 'lines with "error"'], ['grep -i error app.log', 'any capitals'], ['sudo grep -rn 3000 /etc/nginx', 'search a whole folder, with line numbers'], ['grep -C 3 failed file', '3 lines before and after each hit']]);
add('wc', G.read, 'count lines, words and bytes', c => { const o = opts(c, 'wc', 'lwc'), any = o.has('l') || o.has('w') || o.has('c'); return inputs(c, 'wc', o.rest, (t, f) => { const r = [[o.has('l'), t.split('\n').length - 1], [o.has('w'), t.split(/\s+/).filter(Boolean).length], [o.has('c'), bytes(t)]].filter(x => !any || x[0]).map(x => String(x[1])); c.out((r.length > 1 ? r.map(x => x.padStart(Math.max(...r.map(y => y.length)))).join(' ') : r[0]) + (f ? ' ' + f : '') + '\n'); }); }, [['wc -l file', 'how many lines']]);
add('sort', G.read, 'put lines in order', c => {
  const o = opts(c, 'sort', 'nrhu', 'kt'), all: string[] = [], r = inputs(c, 'sort', o.rest, t => all.push(...lines(t))), k = parseInt(o.val('k') ?? '0', 10);
  const key = (s: string) => (k ? (o.val('t') ? s.split(o.val('t')!) : s.trim().split(/\s+/)).slice(k - 1).join(' ') : s), hn = (s: string) => { const m = /^\s*(-?[\d.]+)([KMGT]?)/.exec(s); return m ? Number(m[1]) * 1024 ** (' KMGT'.indexOf(m[2] || ' ')) : 0; };
  const num = (s: string) => parseFloat(s) || 0; const plain = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  let s = all.sort((a, b) => (o.has('h') ? hn(key(a)) - hn(key(b)) : o.has('n') ? num(key(a)) - num(key(b)) : plain(key(a), key(b))) || plain(a, b)); if (o.has('r')) s = s.reverse(); if (o.has('u')) s = s.filter((x, i) => x !== s[i - 1]);
  c.out(s.map(x => x + '\n').join('')); return r;
}, [['du -sh * | sort -h', 'smallest to biggest'], ['sort file | uniq -c | sort -rn', 'the most common lines first']]);
add('uniq', G.read, 'squash repeated lines', c => { const o = opts(c, 'uniq', 'cdu'); return inputs(c, 'uniq', o.rest, t => { const g: [string, number][] = []; for (const l of lines(t)) { if (g.length && g[g.length - 1][0] === l) g[g.length - 1][1]++; else g.push([l, 1]); } for (const [l, n] of g) if ((!o.has('d') || n > 1) && (!o.has('u') || n === 1)) c.out((o.has('c') ? String(n).padStart(7) + ' ' : '') + l + '\n'); }); });
add('cut', G.read, 'keep one part of each line', c => { const o = opts(c, 'cut', 's', 'dfc'), d = o.val('d') ?? '\t', spec = o.val('f') ?? o.val('c'); if (!spec) throw new Stop('cut: you must specify a list of bytes, characters, or fields\n'); const want = spec.split(',').map(x => { const [a, b] = x.split('-'); return [a ? Number(a) : 1, x.includes('-') ? (b ? Number(b) : Infinity) : Number(a)]; }), ok = (_: string, i: number) => want.some(([a, b]) => i + 1 >= a && i + 1 <= b); return inputs(c, 'cut', o.rest, t => { for (const l of lines(t)) c.out((o.val('f') ? (l.includes(d) ? l.split(d).filter(ok).join(d) : l) : [...l].filter(ok).join('')) + '\n'); }); }, [["cut -d: -f1 /etc/passwd", 'just the user names']]);
add('awk', G.read, "print chosen columns (only the simple '{print $1}' kind)", c => {
  const o = opts(c, 'awk', '', 'F'), rest = [...o.rest], m = /^\s*(?:\/(.*)\/|(\$\d+|NF)\s*(==|>|<|~)\s*("?)(.*?)\4)?\s*(?:\{\s*print\s*(.*?)\s*\})?\s*$/.exec(rest.shift() ?? '');
  if (!m) throw new Stop("awk: the game only has the simple kind, like awk '{print $1, $9}' or awk '/word/ {print $2}'\n", 2);
  return inputs(c, 'awk', rest, t => { for (const l of lines(t)) {
    const f = o.val('F') ? l.split(o.val('F')!) : l.trim().split(/\s+/), g = (x: string) => (x === 'NF' ? String(f.length) : x === '$NF' ? f[f.length - 1] : x === '$0' ? l : x[0] === '$' ? f[Number(x.slice(1)) - 1] ?? '' : x.replace(/^"|"$/g, ''));
    if (m[1] !== undefined && !new RegExp(m[1]).test(l)) continue;
    if (m[2]) { const a = g(m[2]), b = m[5]; if (!(m[3] === '==' ? a === b : m[3] === '~' ? new RegExp(b.replace(/^\/|\/$/g, '')).test(a) : m[3] === '>' ? Number(a) > Number(b) : Number(a) < Number(b))) continue; }
    c.out((m[6] ? m[6].split(/\s*,\s*/).map(x => (x.match(/"[^"]*"|\S+/g) ?? []).map(g).join('')).join(' ') : l) + '\n');
  } });
}, [["awk '{print $1}' access.log", 'the first word of each line'], ["awk -F: '{print $1}' /etc/passwd", 'split on : instead of spaces']]);

// ---------------------------------------------------------------- change files
add('nano', G.change, 'edit a file', c => {
  const o = opts(c, 'nano', 'lwBS'), f = o.rest[0]; if (!f) throw new Stop('nano: give it a file name, like: nano notes.txt\n');
  const p = c.path(f), d = c.m.disk, me = c.cred; let text = '', isNew = false;
  try { const n = d.node(p, me); if (n.kind === 'dir') throw new Stop(`nano: ${f} is a directory\n`); if (n.bulk) throw new Stop(`nano: ${f} is ${human(d.size(n))}, too big to edit. Try tail.\n`); text = d.read(p, me); if (text.startsWith(GZ) || text.startsWith('\x7f')) throw new Stop(`nano: ${f} isn't a text file\n`); }
  catch (e) { if (!(e instanceof FsError)) throw e; if (e.code !== 'ENOENT') throw new Stop(`nano: ${f}: ${e.message}\n`); isNew = true; }
  const locked = isNew ? !d.exists(dirname(p)) || !d.can(d.node(dirname(p)), me, 2) : !d.can(d.node(p), me, 2);
  c.ask({ kind: 'edit', path: p, text, isNew, locked, save: (to, s) => { try { d.write(normalize(to, c.sh.cwd), s, me); return null; } catch (e) { return (e as Error).message; } } });
}, [['sudo nano /etc/hosts', 'system files need sudo'], ['nano notes.txt', 'Ctrl+O saves, Ctrl+X leaves']]);
add('echo', G.change, 'print some text (or put it in a file with >)', c => { const n = c.args[0] === '-n', e = c.args[0] === '-e'; const s = (n || e ? c.args.slice(1) : c.args).join(' '); c.out((e ? s.replace(/\\n/g, '\n').replace(/\\t/g, '\t') : s) + (n ? '' : '\n')); }, [['echo hello > file', 'replace the file'], ['echo hello >> file', 'add to the end']], true);
add('touch', G.change, 'make an empty file, or update its date', c => { for (const f of c.args) { const p = c.path(f); if (c.m.disk.exists(p, c.cred)) c.m.disk.node(p, c.cred).mtime = c.m.now(); else c.m.disk.write(p, '', c.cred); } });
add('mkdir', G.change, 'make a folder', c => { const o = opts(c, 'mkdir', 'pv', 'm'); let code = 0; for (const f of o.rest) { try { if (o.has('p')) { let at = ''; for (const x of c.path(f).split('/').filter(Boolean)) { at += '/' + x; if (!c.m.disk.exists(at)) c.m.disk.mkdir(at, c.cred); } } else c.m.disk.mkdir(c.path(f), c.cred); } catch (e) { code = 1; c.err(`mkdir: cannot create directory '${f}': ${(e as Error).message}\n`); } } return code; });
add('rm', G.change, 'delete files (there is no undo)', c => {
  const o = opts(c, 'rm', 'rRfvi', '', { recursive: 'r', force: 'f', 'no-preserve-root': 'i' }), deep = o.has('r') || o.has('R'); let code = 0;
  for (const f of o.rest) {
    const p = c.path(f);
    if (p === '/' && !o.has('i')) { c.err("rm: it is dangerous to operate recursively on '/'\nrm: use --no-preserve-root to override this failsafe\n"); code = 1; continue; }
    try { const n = c.m.disk.node(p, c.cred, false); if (n.kind === 'dir' && !deep) throw new FsError('EISDIR'); if (p === '/') { for (const k of [...n.kids.keys()]) c.m.disk.unlink('/' + k, c.cred, true); } else c.m.disk.unlink(p, c.cred, true); if (o.has('v')) c.out(`removed '${f}'\n`); }
    catch (e) { if (o.has('f') && (e as FsError).code === 'ENOENT') continue; code = 1; c.err(`rm: cannot remove '${f}': ${(e as Error).message}\n`); }
  }
  return code;
}, [['rm old.txt', 'delete one file'], ['rm -r old-folder', 'delete a folder and everything in it']]);
add('rmdir', G.change, 'delete an empty folder', c => { for (const f of c.args) { try { if (c.m.disk.node(c.path(f), c.cred, false).kind !== 'dir') throw new FsError('ENOTDIR'); c.m.disk.unlink(c.path(f), c.cred); } catch (e) { c.err(`rmdir: failed to remove '${f}': ${(e as Error).message}\n`); return 1; } } });
const target = (c: Ctx, from: string, to: string) => { const t = c.path(to); return c.m.disk.exists(t, c.cred) && c.m.disk.node(t, c.cred).kind === 'dir' ? normalize(basename(c.path(from)), t) : t; };
add('cp', G.change, 'copy files', c => {
  const o = opts(c, 'cp', 'rRapvf'), to = o.rest.pop(), d = c.m.disk; let code = 0; if (!to || !o.rest.length) throw new Stop('cp: missing file operand\n');
  const copy = (a: string, b: string) => { const n = d.node(a, c.cred); if (n.kind === 'dir') { if (!d.exists(b)) d.mkdir(b, c.cred); for (const [k] of d.list(a, c.cred)) copy(a + '/' + k, b + '/' + k); return; } const fresh = !d.exists(b); if (n.bulk > d.free()) throw new FsError('ENOSPC'); const x = d.write(b, d.read(a, c.cred), c.cred); x.bulk = n.bulk; if (fresh) x.mode = n.mode & 0o755; if (o.has('a') || o.has('p')) { x.mode = n.mode; x.mtime = n.mtime; if (c.cred.user === 'root') { x.owner = n.owner; x.group = n.group; } } };
  for (const f of o.rest) { try { if (d.node(c.path(f), c.cred).kind === 'dir' && !o.has('r') && !o.has('R') && !o.has('a')) { c.err(`cp: -r not specified; omitting directory '${f}'\n`); code = 1; continue; } const t = target(c, f, to); if (t === c.path(f)) { c.err(`cp: '${f}' and '${to}' are the same file\n`); code = 1; continue; } copy(c.path(f), t); } catch (e) { code = 1; c.err((e as FsError).code === 'EACCES' && d.exists(c.path(f), c.cred) ? `cp: cannot copy '${f}' to '${to}': ${(e as Error).message}\n` : `cp: cannot stat '${f}': ${(e as Error).message}\n`); } }
  return code;
}, [['cp site.conf site.conf.bak', 'keep a copy before you change something'], ['cp -r a b', 'a whole folder']]);
add('mv', G.change, 'move or rename files', c => { const o = opts(c, 'mv', 'fvin'), to = o.rest.pop(); let code = 0; if (!to || !o.rest.length) throw new Stop('mv: missing file operand\n'); for (const f of o.rest) { try { c.m.disk.rename(c.path(f), target(c, f, to), c.cred); } catch (e) { code = 1; c.err((e as FsError).code === 'ENOENT' ? `mv: cannot stat '${f}': ${(e as Error).message}\n` : `mv: cannot move '${f}' to '${to}': ${(e as Error).message}\n`); } } return code; });
add('ln', G.change, 'make a link to a file (with -s)', c => { const o = opts(c, 'ln', 'sf'); if (!o.has('s')) throw new Stop('ln: the game only has ln -s\n'); const [a, b] = o.rest; if (!a) throw new Stop('ln: missing file operand\n'); const t = target(c, a, b ?? '.'); if (o.has('f') && c.m.disk.exists(t, c.cred, false)) c.m.disk.unlink(t, c.cred); try { c.m.disk.symlink(a, t, c.cred); } catch (e) { c.err(`ln: failed to create symbolic link '${b ?? basename(a)}': ${(e as Error).message}\n`); return 1; } }, [['sudo ln -s /etc/nginx/sites-available/x /etc/nginx/sites-enabled/', 'switch a site on']]);
add('truncate', G.change, 'cut a file down to a size', c => { const o = opts(c, 'truncate', 'c', 's', { size: 's' }), s = o.val('s'); if (s !== '0') throw new Stop("truncate: the game only has -s 0 (empty the file)\n"); for (const f of o.rest) c.m.disk.write(c.path(f), '', c.cred); }, [['sudo truncate -s 0 big.log', 'empty a log without deleting it']]);
add('sed', G.change, 'find and replace in a file', c => {
  const o = opts(c, 'sed', 'inEr', 'e'), rest = [...o.rest], s = o.val('e') ?? rest.shift() ?? '';
  let f: (l: string[]) => string[];
  const a = /^(?:(\d+)|\/(.*?)\/)?s(.)(.*)$/s.exec(s), b = /^(?:(\d+|\$)(?:,(\d+|\$))?|\/(.*)\/)([pd])$/.exec(s);
  if (b) { const at = (x: string, l: string[]) => (x === '$' ? l.length : Number(x)), hit = (x: string, i: number, l: string[]) => (b[3] !== undefined ? new RegExp(b[3]).test(x) : i + 1 >= at(b[1], l) && i + 1 <= at(b[2] ?? b[1], l)); f = l => (b[4] === 'd' ? l.filter((x, i) => !hit(x, i, l)) : o.has('n') ? l.filter((x, i) => hit(x, i, l)) : l.flatMap((x, i) => (hit(x, i, l) ? [x, x] : [x]))); }
  else if (a) {
    const p: string[] = ['']; for (let i = 0; i < a[4].length; i++) { const x = a[4][i]; if (x === '\\' && a[4][i + 1] === a[3]) { p[p.length - 1] += a[3]; i++; } else if (x === '\\') { p[p.length - 1] += x + a[4][++i]; } else if (x === a[3]) p.push(''); else p[p.length - 1] += x; }
    if (p.length !== 3) throw new Stop(`sed: -e expression #1, char ${s.length}: unterminated \`s' command\n`);
    const src = o.has('E') || o.has('r') ? p[0] : p[0].replace(/\\([|+?(){}])|([|+?(){}])/g, (_, x, y) => x ?? '\\' + y), re = new RegExp(src, (p[2].includes('g') ? 'g' : '') + (/i/i.test(p[2]) ? 'i' : '')), to = p[1].replace(/\$/g, '$$$$').replace(/\\(\d)/g, '$$$1').replace(/(^|[^\\])&/g, '$1$$&').replace(/\\(.)/g, '$1');
    f = l => l.map((x, i) => ((a[1] && i + 1 !== Number(a[1])) || (a[2] !== undefined && !new RegExp(a[2]).test(x)) ? x : x.replace(re, to)));
  } else throw new Stop("sed: the game has s/old/new/, /word/d, 5d and -n 5,10p\n");
  if (!o.has('i')) return inputs(c, 'sed', rest, t => c.out(f(lines(t)).map(x => x + '\n').join('')));
  return inputs(c, 'sed', rest, (t, name) => { const p = c.path(name), dir = c.m.disk.node(dirname(p), c.cred); if (!c.m.disk.can(dir, c.cred, 2)) throw new Stop(`sed: couldn't open temporary file ${dirname(name)}/sedGame: Permission denied\n`, 4); const n = c.m.disk.node(p, c.cred); c.m.disk.put(n, f(lines(t)).join('\n') + (t.endsWith('\n') ? '\n' : '')); });
}, [['sed -n 5,10p file', 'show lines 5 to 10'], ["sudo sed -i 's/old/new/' file", 'replace in the file itself']]);
add('tee', G.change, 'show text and save it to a file too', c => { const o = opts(c, 'tee', 'a'); c.out(c.stdin ?? ''); for (const f of o.rest) c.m.disk.write(c.path(f), c.stdin ?? '', c.cred, o.has('a')); }, [['echo text | sudo tee /etc/file', 'write to a file that needs sudo']]);

// ---------------------------------------------------------------- people and permissions
add('whoami', G.who, 'which user am I', c => c.out(c.cred.user + '\n'));
add('id', G.who, 'a user and their groups', c => { const u = c.m.users.get(c.args[0] ?? c.cred.user), g = c.m.groups(); if (!u) { c.err(`id: '${c.args[0]}': no such user\n`); return 1; } c.out(`uid=${u.uid}(${u.name}) gid=${u.uid}(${u.name}) groups=${u.groups.map(x => `${g.get(x)!.gid}(${x})`).join(',')}\n`); });
add('groups', G.who, 'which groups a user is in', c => { const u = c.m.users.get(c.args[0] ?? c.cred.user); if (!u) { c.err(`groups: '${c.args[0]}': no such user\n`); return 1; } c.out((c.args[0] ? u.name + ' : ' : '') + u.groups.join(' ') + '\n'); });
add('sudo', G.who, 'run one command as the administrator (root)', c => {
  let i = 0, user = 'root', login = false;
  for (; i < c.args.length && c.args[i].startsWith('-'); i++) { const a = c.args[i]; if (a === '-u') user = c.args[++i]; else if (a.startsWith('-u')) user = a.slice(2); else if (a === '-i' || a === '-s') login = true; else if (a === '-n' || a === '-E' || a === '-H') { /* fine */ } else if (a === '-l') { c.out(`User ${c.cred.user} may run the following commands on ${c.m.hostname}:\n    (ALL : ALL) NOPASSWD: ALL\n`); return 0; } else throw new Stop(`sudo: option ${a} isn't in the game\n`); }
  if (c.cred.user !== 'root' && !c.cred.groups.includes('sudo')) throw new Stop(`${c.cred.user} is not in the sudoers file.\n`);
  if (!c.m.users.has(user)) throw new Stop(`sudo: unknown user ${user}\nsudo: error initializing audit plugin sudoers_audit\n`);
  const rest = c.args.slice(i);
  if (!rest.length) { if (!login) throw new Stop('usage: sudo command, for example: sudo systemctl restart nginx\n'); c.sh.pending = user; return 0; }
  if (commands[rest[0]]?.builtin) throw new Stop(`sudo: ${rest[0]}: command not found\n`);
  c.m.log('sudo', 'sudo', `${c.cred.user} : TTY=pts/0 ; PWD=${c.sh.cwd} ; USER=${user} ; COMMAND=${rest.join(' ')}`);
  const home = c.sh.env.HOME; c.sh.env.HOME = c.m.users.get(user)!.home;
  try { return c.sh.as(user, () => c.sh.run(rest, c.stdin, { out: c.out, err: s => c.err(s.replace(/^-bash: (.*): No such file/, 'sudo: $1: command not found, no such file')), ask: c.tty ? c.ask : undefined })); } finally { c.sh.env.HOME = home; }
}, [['sudo systemctl restart nginx', 'one command as root'], ['sudo -u postgres psql', 'as another user'], ['sudo -i', 'become root until you type exit']]);
add('su', G.who, 'become another user', c => { const u = c.args.filter(a => a !== '-' && a !== '-l')[0] ?? 'root'; if (!c.m.users.has(u)) throw new Stop(`su: user ${u} does not exist or the user entry does not contain all the required fields\n`); if (c.cred.user !== 'root') throw new Stop(`su: you don't have ${u}'s password. Try: sudo su - ${u}\n`); if (c.m.users.get(u)!.shell.endsWith('nologin')) { c.out('This account is currently not available.\n'); return 1; } c.sh.pending = u; }, [['sudo su - postgres', 'become postgres until you type exit']]);
add('chmod', G.who, 'change who may read, write or run a file', c => {
  const o = opts({ ...c, args: c.args.map(a => (/^-[rwx]+$/.test(a) ? 'a' + a : a)) }, 'chmod', 'Rv'), [spec, ...files] = o.rest, d = c.m.disk; let code = 0; if (!files.length) throw new Stop(`chmod: missing operand\n`);
  const next = (n: Inode): number => { if (/^[0-7]{3,4}$/.test(spec)) return parseInt(spec, 8); let m = n.mode; for (const part of spec.split(',')) { const x = /^([ugoa]*)([+=-])([rwxX]*)$/.exec(part); if (!x) throw new Stop(`chmod: invalid mode: '${spec}'\nTry 'chmod --help' for more information.\n`); let b = 0; if (x[3].includes('r')) b |= 4; if (x[3].includes('w')) b |= 2; if (x[3].includes('x') || (x[3].includes('X') && (n.kind === 'dir' || n.mode & 0o111))) b |= 1; for (const w of (x[1] || 'a').replace('a', 'ugo')) { const s = { u: 6, g: 3, o: 0 }[w]!; m = x[2] === '+' ? m | (b << s) : x[2] === '-' ? m & ~(b << s) : (m & ~(7 << s)) | (b << s); } } return m; };
  const go = (n: Inode, f: string) => { if (c.cred.user !== 'root' && n.owner !== c.cred.user) { code = 1; c.err(`chmod: changing permissions of '${f}': Operation not permitted\n`); } else n.mode = next(n); if (o.has('R')) for (const [k, x] of n.kids) go(x, f + '/' + k); };
  for (const f of files) { try { go(d.node(c.path(f), c.cred), f); } catch (e) { if (e instanceof Stop) throw e; code = 1; c.err(`chmod: cannot access '${f}': ${(e as Error).message}\n`); } }
  return code;
}, [['chmod 600 secret', 'only the owner can read and write it'], ['chmod +x script.sh', 'allow it to be run']]);
add('chown', G.who, 'change who owns a file', c => { const o = opts(c, 'chown', 'Rv'), [spec, ...files] = o.rest; let code = 0; if (!files.length) throw new Stop('chown: missing operand\n'); const [u, g] = spec.split(':'), gs = c.m.groups(); if (u && !c.m.users.has(u)) throw new Stop(`chown: invalid user: '${spec}'\n`); if (g && !gs.has(g)) throw new Stop(`chown: invalid group: '${spec}'\n`); const go = (n: Inode, f: string) => { if (c.cred.user !== 'root') { code = 1; c.err(`chown: changing ownership of '${f}': Operation not permitted\n`); return; } if (u) n.owner = u; if (g) n.group = g; else if (spec.endsWith(':')) n.group = u; if (o.has('R')) for (const [k, x] of n.kids) go(x, f + '/' + k); }; for (const f of files) { try { go(c.m.disk.node(c.path(f), c.cred), f); } catch (e) { code = 1; c.err(`chown: cannot access '${f}': ${(e as Error).message}\n`); } } return code; }, [['sudo chown shop:shop file', 'give it to user shop and group shop']]);

// ---------------------------------------------------------------- services and health
const svc = (m: Machine, n: string): Service | undefined => m.services.get(n.replace(/\.service$/, ''));
const jline = (m: Machine, l: JournalLine) => `${fmt.syslog(l.t)} ${m.hostname} ${l.ident}[${l.pid}]: ${l.msg}\n`;
function statusText(c: Ctx, s: Service): string {
  const m = c.m, up = s.active === 'active', col = (x: string, k: string) => (c.tty ? k + x + C.x : x), t = `${fmt.wd(s.since)} ${fmt.ymd(s.since)} ${fmt.hms(s.since)} UTC; ${ago(m.now() - s.since)}`;
  let o = `${col('●', up ? C.ok : s.active === 'failed' ? C.bad : '')} ${s.name}.service - ${s.desc}\n     Loaded: loaded (/etc/systemd/system/${s.name}.service; ${s.enabled ? 'enabled' : 'disabled'}; preset: enabled)\n`;
  o += `     Active: ${up ? col('active (running)', C.ok) + ` since ${t}` : s.active === 'failed' ? col('failed', C.bad) + ` (Result: ${s.code === 9 ? 'signal' : 'exit-code'}) since ${t}` : `inactive (dead) since ${t}`}\n`;
  if (up) { const ps = m.procs().filter(p => p.unit === s.name); o += `   Main PID: ${s.pid} (${s.cmd.split(/[\s:]/)[0].split('/').pop()})\n      Tasks: ${ps.length}\n     Memory: ${(ps.reduce((a, p) => a + p.rss, 0) / 1024).toFixed(1)}M\n     CGroup: /system.slice/${s.name}.service\n` + ps.map((p, i) => `             ${i === ps.length - 1 ? '└─' : '├─'}${p.pid} ${p.cmd}\n`).join(''); }
  else if (s.active === 'failed') o += `   Main PID: ${s.pid} (code=${s.code === 9 ? 'killed, signal=KILL' : 'exited, status=1/FAILURE'})\n`;
  const j = m.journal.filter(l => l.unit === s.name).slice(-10);
  if (!c.cred.groups.some(g => g === 'adm' || g === 'root' || g === 'sudo')) return o;
  return o + (j.length ? '\n' + j.map(l => (l.bad ? col(jline(m, l).trimEnd(), C.bad) + '\n' : jline(m, l))).join('') : '');
}
add('systemctl', G.sys, 'see, start, stop and restart services', c => {
  const o = opts(c, 'systemctl', 'alnfq', 't', { 'no-pager': 'l', all: 'a', failed: 'f', now: 'n', type: 't', quiet: 'q' }), [verb = o.has('f') ? 'list-units' : 'list-units', ...names] = o.rest, m = c.m; let code = 0;
  const need = (what: string) => { if (c.cred.user !== 'root') throw new Stop(`Failed to ${what}: Interactive authentication required.\n(That means: not allowed. Try it with sudo.)\n`); };
  const each = (f: (s: Service) => void) => { if (!names.length) throw new Stop(`systemctl ${verb}: which service?\n`); for (const n of names) { const s = svc(m, n); if (s) f(s); else { code = verb === 'status' || verb === 'is-active' ? 4 : 5; c.err(verb === 'status' ? `Unit ${n.replace(/\.service$/, '')}.service could not be found.\n` : `Failed to ${verb} ${n.replace(/\.service$/, '')}.service: Unit ${n.replace(/\.service$/, '')}.service not found.\n`); } } };
  const begin = (s: Service) => { if (m.start(s.name)) { code = 1; c.err(`Job for ${s.name}.service failed because the control process exited with error code.\nSee "systemctl status ${s.name}.service" and "journalctl -xeu ${s.name}.service" for details.\n`); } };
  switch (verb) {
    case 'status': if (!names.length) names.push(...m.services.keys()); each(s => { c.out(statusText(c, s)); if (s.active !== 'active') code = 3; }); break;
    case 'start': each(s => { need(`start ${s.name}.service`); begin(s); }); break;
    case 'stop': each(s => { need(`stop ${s.name}.service`); m.stop(s.name); }); break;
    case 'restart': each(s => { need(`restart ${s.name}.service`); m.stop(s.name); begin(s); }); break;
    case 'reload': case 'reload-or-restart': each(s => { need(`reload ${s.name}.service`); if (s.active !== 'active') { code = 1; c.err(`${s.name}.service is not active, cannot reload.\n`); } else if (!s.reload) { code = 1; c.err(`Failed to reload ${s.name}.service: Job type reload is not applicable for unit ${s.name}.service.\n`); } else { const why = s.reload(m, s); m.log(s.name, 'systemd', why ? `Reload failed for ${s.name}.service - ${s.desc}.` : `Reloaded ${s.name}.service - ${s.desc}.`, { bad: !!why }); if (why) { code = 1; c.err(`Job for ${s.name}.service failed.\nSee "systemctl status ${s.name}.service" and "journalctl -xeu ${s.name}.service" for details.\n`); } } }); break;
    case 'enable': case 'disable': each(s => { need(`${verb} unit`); const on = verb === 'enable'; if (s.enabled !== on) c.err(on ? `Created symlink /etc/systemd/system/multi-user.target.wants/${s.name}.service → /etc/systemd/system/${s.name}.service.\n` : `Removed "/etc/systemd/system/multi-user.target.wants/${s.name}.service".\n`); s.enabled = on; if (o.has('n')) { if (on) begin(s); else m.stop(s.name); } }); break;
    case 'is-active': each(s => { c.out(s.active + '\n'); if (s.active !== 'active') code = 3; }); break;
    case 'is-enabled': each(s => { c.out((s.enabled ? 'enabled' : 'disabled') + '\n'); if (!s.enabled) code = 1; }); break;
    case 'is-failed': each(s => { c.out(s.active + '\n'); if (s.active !== 'failed') code = 1; }); break;
    case 'reset-failed': need('reset failed state'); for (const s of m.services.values()) if (s.active === 'failed' && (!names.length || names.includes(s.name))) s.active = 'inactive'; break;
    case 'daemon-reload': need('reload daemon'); break;
    case 'cat': each(s => { const p = `/etc/systemd/system/${s.name}.service`; c.out(`# ${p}\n${m.disk.exists(p) ? m.disk.read(p) : ''}`); }); break;
    case 'list-units': { const all = [...m.services.values()].filter(s => (o.has('f') ? s.active === 'failed' : o.has('a') || s.active !== 'inactive')).sort((a, b) => (a.name < b.name ? -1 : 1)), w = Math.max(6, ...all.map(s => s.name.length + 8)); c.out(`  ${'UNIT'.padEnd(w)} LOAD   ACTIVE   SUB     DESCRIPTION\n`); for (const s of all) c.out(`${s.active === 'failed' ? (c.tty ? C.bad + '●' + C.x : '●') : ' '} ${(s.name + '.service').padEnd(w)} loaded ${(s.active === 'failed' && c.tty ? C.bad : '') + s.active.padEnd(8) + (s.active === 'failed' && c.tty ? C.x : '')} ${(s.active === 'active' ? 'running' : s.active === 'failed' ? 'failed' : 'dead').padEnd(7)} ${s.desc}\n`); c.out(`\n${all.length} loaded units listed.\n`); break; }
    case 'list-unit-files': for (const s of m.services.values()) c.out(`${(s.name + '.service').padEnd(24)} ${s.enabled ? 'enabled' : 'disabled'}\n`); break;
    case 'list-timers': c.out('0 timers listed.\n'); break;
    default: throw new Stop(`systemctl: "${verb}" isn't in the game (try: man systemctl)\n`);
  }
  return code;
}, [['systemctl status nginx', 'is it running, and its last log lines'], ['systemctl --failed', 'anything that failed'], ['sudo systemctl restart nginx', 'stop and start it'], ['sudo systemctl reload nginx', 'read new settings without stopping'], ['sudo systemctl enable nginx', 'start it by itself after a reboot']]);
add('journalctl', G.sys, 'read the system log', c => {
  const o = opts(c, 'journalctl', 'fexrkbqa', 'unpSU', { 'no-pager': 'q', since: 'S', until: 'U', unit: 'u', lines: 'n', follow: 'f', priority: 'p', 'pager-end': 'e', reverse: 'r', boot: 'b' }), m = c.m, now = m.now();
  if (!c.cred.groups.some(g => ['adm', 'root', 'sudo'].includes(g))) { c.err('Hint: You are currently not seeing messages from other users and the system.\nNo journal files were opened due to insufficient permissions.\n'); return 1; }
  const when = (s: string): number => { const d = new Date(now); let x: RegExpExecArray | null; if (s === 'today') return d.setHours(0, 0, 0, 0); if (s === 'yesterday') return d.setHours(0, 0, 0, 0) - DAY; if ((x = /^-?(\d+)\s*(s|sec|m|min|h|hour|d|day|w|week)\w*( ago)?$/.exec(s))) return now - Number(x[1]) * ({ s: 1000, m: MIN, h: HOUR, d: DAY, w: 7 * DAY } as Record<string, number>)[x[2][0]]; const t = Date.parse(/^\d+:\d+/.test(s) ? `${fmt.ymd(now)}T${s.padEnd(5, '0')}` : s.replace(' ', 'T') + (s.length <= 10 ? 'T00:00:00' : '')); if (isNaN(t)) throw new Stop(`Failed to parse timestamp: ${s}\n`); return t; };
  const unit = o.val('u')?.replace(/\.service$/, ''), p = o.val('p'), from = o.val('S') ? when(o.val('S')!) : 0, to = o.val('U') ? when(o.val('U')!) : Infinity;
  const since = o.has('b') ? m.boot : 0;
  const ok = (l: JournalLine) => l.t >= since && (!unit || l.unit === unit) && (!p || l.bad) && l.t >= from && l.t <= to;
  let l = m.journal.filter(ok).sort((a, b) => a.t - b.t); const n = o.val('n') ?? (o.has('f') ? '10' : undefined); if (n) l = l.slice(-Number(n)); if (o.has('r')) l.reverse();
  const paint = (x: JournalLine) => (c.tty && x.bad ? C.bad + jline(m, x).trimEnd() + C.x + '\n' : jline(m, x)), text = l.length ? l.map(paint).join('') : '-- No entries --\n';
  if (c.tty && !n && !o.has('q') && !o.has('f') && l.length > 60) { c.ask({ kind: 'pager', text: l.map(x => jline(m, x)).join(''), title: 'journalctl' + (o.has('e') ? ' (end)' : '') }); return 0; }
  c.out(text);
  if (o.has('f')) { let seen = m.journal[m.journal.length - 1]; c.ask({ kind: 'follow', poll: () => { const i = m.journal.lastIndexOf(seen), add = m.journal.slice(i + 1); if (add.length) seen = add[add.length - 1]; return add.filter(ok).map(paint).join(''); } }); }
}, [['journalctl -u nginx', 'the log of one service'], ['journalctl -u nginx -n 30', 'only the last 30 lines'], ['journalctl -p err --since "1 hour ago"', 'recent errors from everything'], ['journalctl -f', 'watch it live (Ctrl+C to stop)']]);
add('ps', G.sys, 'list running programs', c => {
  const a = c.args.join(''), f = a.includes('e') || a.includes('f'), all = /a|e/.test(a), m = c.m, up = (t: number) => { const s = Math.floor((m.now() - t) / 1000 / 400); return `${Math.floor(s / 60)}:${two(s % 60)}`; }, st = (t: number) => (m.now() - t < DAY ? fmt.hms(t).slice(0, 5) : fmt.mon(t) + two(new Date(t).getDate()));
  const ps = [...m.procs(), { pid: 31002, ppid: 1, user: c.sh.user, cmd: '-bash', cpu: 0, rss: 5200, since: m.now() - 2 * MIN }, { pid: 31077, ppid: 31002, user: c.cred.user, cmd: 'ps ' + c.args.join(' '), cpu: 0, rss: 3300, since: m.now() }];
  if (!all) { c.out('    PID TTY          TIME CMD\n  31002 pts/0    00:00:00 bash\n  31077 pts/0    00:00:00 ps\n'); return; }
  if (f && !a.includes('u')) { c.out('UID          PID    PPID  C STIME TTY          TIME CMD\n'); for (const p of ps) c.out(`${p.user.padEnd(8)} ${String(p.pid).padStart(7)} ${String(p.ppid).padStart(7)} ${String(Math.round(p.cpu)).padStart(2)} ${st(p.since).padEnd(5)} ?        ${up(p.since).padStart(8, '00:00:00'.slice(0, 8))} ${p.cmd}\n`); return; }
  c.out('USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n');
  for (const p of ps) c.out(`${p.user.padEnd(8)} ${String(p.pid).padStart(7)} ${p.cpu.toFixed(1).padStart(4)} ${((p.rss * 102400) / m.memory).toFixed(1).padStart(4)} ${String(p.rss * 3).padStart(6)} ${String(p.rss).padStart(5)} ?        S${p.pid === 1 ? 's' : ' '}   ${st(p.since).padEnd(5)} ${up(p.since).padStart(6)} ${p.cmd}\n`);
}, [['ps aux', 'everything that is running'], ['ps aux | grep nginx', 'is it there']]);
const load = (m: Machine) => { const x = m.procs().reduce((a, p) => a + p.cpu, 0) / 100; return [x + 0.04, x + 0.06, x + 0.05].map(n => n.toFixed(2)).join(', '); };
const upText = (m: Machine) => { const u = m.now() - m.boot, d = Math.floor(u / DAY); return ` ${fmt.hms(m.now())} up ${d ? `${d} day${d > 1 ? 's' : ''}, ` : ''}${String(Math.floor((u % DAY) / HOUR)).padStart(2)}:${two(Math.floor((u % HOUR) / MIN))},  1 user,  load average: ${load(m)}`; };
function reboot(c: Ctx) {
  if (c.cred.user !== 'root') throw new Stop('Call to Reboot failed: Interactive authentication required.\n(That means: not allowed. Try it with sudo.)\n');
  c.m.reboot(); c.out(`\nBroadcast message from root@${c.m.hostname}: The system will reboot now!\n`); c.ask({ kind: 'exit' });
}
add('reboot', G.sys, 'restart the whole server (everyone is disconnected)', c => { opts(c, 'reboot', ''); reboot(c); }, [['sudo reboot', 'restart the server, to check everything comes back by itself']]);
add('shutdown', G.sys, 'restart the server, with -r', c => {
  const o = opts(c, 'shutdown', 'rhP', '', { reboot: 'r', halt: 'h', poweroff: 'P' });
  if (!o.has('r')) throw new Stop("The game won't turn the server off: nobody could switch it back on. Use shutdown -r now, or reboot, to restart it.\n");
  reboot(c);
}, [['sudo shutdown -r now', 'the same as sudo reboot']]);
add('uptime', G.sys, 'how long it has been on, and how busy it is', c => c.out(upText(c.m) + '\n'));
add('top', G.sys, 'the busiest programs right now', c => { const m = c.m, ps = [...m.procs()].sort((a, b) => b.cpu - a.cpu || b.rss - a.rss).slice(0, 12), used = m.procs().reduce((a, p) => a + p.rss, 0) / 1024, t = m.memory / 1024 ** 2; c.out(`top -${upText(m)}\nMiB Mem : ${t.toFixed(1)} total, ${(t * 0.94 - used - 500).toFixed(1)} free, ${(used + 180).toFixed(1)} used, 320.0 buff/cache\n\n    PID USER      %CPU  %MEM COMMAND\n`); for (const p of ps) c.out(`${String(p.pid).padStart(7)} ${p.user.padEnd(8)} ${p.cpu.toFixed(1).padStart(5)} ${((p.rss * 102400) / m.memory).toFixed(1).padStart(5)} ${p.cmd.split(' ')[0]}\n`); c.out(`${C.dim}[game: one snapshot. Run it again to refresh.]${C.x}\n`); });
add('free', G.sys, 'how much memory is free', c => { const o = opts(c, 'free', 'hm'), m = c.m, used = m.procs().reduce((a, p) => a + p.rss, 0) * 1024 + 180 * 1024 ** 2, f = (n: number) => (o.has('h') ? human(n).replace(/([KMGT])$/, '$1i') : String(Math.round(n / (o.has('m') ? 1048576 : 1024)))).padStart(12); const cache = 320 * 1048576; c.out(`               total        used        free      shared  buff/cache   available\nMem:    ${f(m.memory)}${f(used)}${f(m.memory - used - cache)}${f(1048576)}${f(cache)}${f(m.memory - used)}\nSwap:   ${f(0)}${f(0)}${f(0)}\n`); }, [['free -h', 'in numbers you can read']]);
add('kill', G.sys, 'stop a program by its number', c => { const hard = c.args.some(a => /^-(9|KILL|SIGKILL)$/.test(a)), pids = c.args.filter(a => /^\d+$/.test(a)).map(Number); let code = 0; if (!pids.length) throw new Stop('kill: usage: kill [-9] pid\n'); for (const p of pids) { const x = c.m.procs().find(q => q.pid === p); if (!x) { code = 1; c.err(`-bash: kill: (${p}) - No such process\n`); } else if (c.cred.user !== 'root' && x.user !== c.cred.user) { code = 1; c.err(`-bash: kill: (${p}) - Operation not permitted\n`); } else if (x.unit && c.m.services.get(x.unit)!.pid === p) c.m.stop(x.unit, hard ? 'kill' : 'stop'); } return code; }, [['sudo kill 1234', 'ask it to stop'], ['sudo kill -9 1234', 'force it']], true);
add('pkill killall', G.sys, 'stop programs by name', c => { const n = c.args.filter(a => a[0] !== '-')[0] ?? ''; let hit = 0; for (const p of c.m.procs()) if (p.unit && c.m.services.get(p.unit)!.pid === p.pid && p.cmd.split(' ')[0].includes(n)) { if (c.cred.user !== 'root') throw new Stop(`pkill: killing pid ${p.pid} failed: Operation not permitted\n`); c.m.stop(p.unit); hit++; } return hit ? 0 : 1; });
add('lsof', G.sys, 'which programs have which files open', c => {
  const m = c.m, dead = c.args.some(a => /^\+?L1$/i.test(a) || a === '+L1'), net = c.args.find(a => /^-i/.test(a)), port = /:(\d+)/.exec(c.args.join(' '))?.[1], file = c.args.find(a => !/^[-+:]/.test(a)), rows: string[] = [];
  const who = (pid: number) => m.procs().find(p => p.pid === pid);
  if (net) for (const l of m.listening()) { const s = m.services.get(l.name)!; if ((!port || Number(port) === l.port) && c.cred.user === 'root') rows.push(`${s.cmd.split(/[\s:]/)[0].split('/').pop()!.slice(0, 9).padEnd(9)} ${String(s.pid).padStart(6)} ${(who(s.pid)?.user ?? '').padEnd(9)} 6u  IPv4  TCP ${l.addr === '0.0.0.0' ? '*' : l.addr}:${l.port} (LISTEN)`); }
  else for (const h of m.disk.held.values()) { const p = who(h.pid); if (!p || (c.cred.user !== 'root' && p.user !== c.cred.user)) continue; if (dead && h.node.linked) continue; if (file && m.disk.real(c.path(file)) !== h.path) continue; rows.push(`${p.cmd.split(/[\s:]/)[0].split('/').pop()!.slice(0, 9).padEnd(9)} ${String(h.pid).padStart(6)} ${p.user.padEnd(9)} 3w  REG  253,1 ${String(m.disk.size(h.node)).padStart(12)} ${h.path}${h.node.linked ? '' : ' (deleted)'}`); }
  if (!rows.length) return 1; c.out(`COMMAND      PID USER      FD  TYPE ${net ? 'NODE NAME' : 'DEVICE     SIZE/OFF NAME'}\n${rows.join('\n')}\n`);
}, [['sudo lsof /var/log/syslog', 'who has this file open'], ['sudo lsof +L1', 'deleted files that still take up space'], ['sudo lsof -i :80', 'who is using port 80']]);
add('crontab', G.sys, 'jobs that run on a schedule for one user', c => { const o = opts(c, 'crontab', 'le', 'u'), u = o.val('u') ?? c.cred.user; if (u !== c.cred.user && c.cred.user !== 'root') throw new Stop('must be privileged to use -u\n'); if (!o.has('l')) throw new Stop('crontab: the game has crontab -l. Shared jobs live in /etc/cron.d\n'); const p = `/var/spool/cron/crontabs/${u}`; if (!c.m.disk.exists(p)) { c.err(`no crontab for ${u}\n`); return 1; } c.out(c.m.disk.read(p)); }, [['crontab -l', 'your jobs'], ['ls /etc/cron.d', 'jobs for the whole server']]);
add('hostname', G.sys, "this server's name", c => c.out((c.args.includes('-I') ? c.m.ip : c.m.hostname) + '\n'));
add('uname', G.sys, 'which system this is', c => c.out(c.args.includes('-a') ? `Linux ${c.m.hostname} 6.8.0-50-generic #51-Ubuntu SMP x86_64 GNU/Linux\n` : c.args.includes('-r') ? '6.8.0-50-generic\n' : 'Linux\n'));
add('date', G.sys, 'the date and time', c => { const t = c.m.now(), d = new Date(t), f = c.args.find(a => a[0] === '+'); if (!f) { c.out(`${fmt.wd(t)} ${fmt.mon(t)} ${String(d.getDate()).padStart(2)} ${fmt.hms(t)} UTC ${d.getFullYear()}\n`); return; } const k: Record<string, string> = { F: fmt.ymd(t), T: fmt.hms(t), Y: String(d.getFullYear()), m: two(d.getMonth() + 1), d: two(d.getDate()), H: two(d.getHours()), M: two(d.getMinutes()), S: two(d.getSeconds()), s: String(Math.floor(t / 1000)), a: fmt.wd(t), b: fmt.mon(t), '%': '%' }; c.out(f.slice(1).replace(/%(.)/g, (a, x) => k[x] ?? a) + '\n'); });

// ---------------------------------------------------------------- network and web
const REASON: Record<number, string> = { 200: 'OK', 201: 'Created', 301: 'Moved Permanently', 302: 'Found', 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 413: 'Request Entity Too Large', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Time-out' };
export function isHere(m: Machine, host: string): boolean { if (['localhost', '127.0.0.1', m.ip, m.hostname].includes(host)) return true; try { return lines(m.disk.read('/etc/hosts')).some(l => { const f = l.replace(/#.*/, '').trim().split(/\s+/); return f.slice(1).includes(host) && ['127.0.0.1', '127.0.1.1', m.ip].includes(f[0]); }); } catch { return false; } }
add('curl', G.net, 'ask a web address for its page', c => {
  const o = opts(c, 'curl', 'IisSvLkfG', 'XHodmwu', { head: 'I', include: 'i', silent: 's', request: 'X', header: 'H', data: 'd', 'max-time': 'm', fail: 'f', output: 'o', 'write-out': 'w' }), url = o.rest[0]; if (!url) throw new Stop("curl: try 'curl --help' for more information\n", 2);
  const u = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url); if (!u) throw new Stop(`curl: (3) URL rejected: Malformed input to a URL function\n`, 3);
  const port = Number(u[3] ?? (u[1] === 'https' ? 443 : 80)); if (!isHere(c.m, u[2])) throw new Stop(o.has('s') && !o.has('S') ? '' : `curl: (6) Could not resolve host: ${u[2]}\n`, 6);
  const head = /^host:\s*(\S+)/i.exec(o.val('H') ?? ''), form = o.val('d'); const r = c.m.request({ method: o.val('X') ?? (form !== undefined ? 'POST' : o.has('I') ? 'HEAD' : 'GET'), path: u[4] ?? '/', host: head ? head[1] : u[2], port, agent: 'curl/8.5.0', form: form !== undefined ? Object.fromEntries(new URLSearchParams(form)) : undefined });
  if (!r) throw new Stop(o.has('s') && !o.has('S') ? '' : `curl: (7) Failed to connect to ${u[2]} port ${port} after 0 ms: Couldn't connect to server\n`, 7);
  if (o.has('v')) c.err(`* Connected to ${u[2]} (127.0.0.1) port ${port}\n> ${o.val('X') ?? 'GET'} ${u[4] ?? '/'} HTTP/1.1\n> Host: ${u[2]}\n>\n`);
  if (o.has('I') || o.has('i') || o.has('v')) (o.has('v') ? c.err : c.out)(`HTTP/1.1 ${r.status} ${REASON[r.status] ?? ''}\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}\n`).join('')}\n`);
  if (o.has('f') && r.status >= 400) throw new Stop(`curl: (22) The requested URL returned error: ${r.status}\n`, 22);
  if (!o.has('I')) { if (o.val('o') === '/dev/null') { /* dropped */ } else if (o.val('o')) c.m.disk.write(c.path(o.val('o')!), r.body, c.cred); else c.out(r.body); }
  if (o.val('w')) c.out(o.val('w')!.replace(/%\{http_code\}/g, String(r.status)).replace(/\\n/g, '\n'));
}, [['curl -I http://localhost', 'only the answer code and headers'], ['curl http://localhost:3000/health', 'ask a program directly on its own port']]);
add('ss netstat', G.net, 'which ports are being listened on', c => { const p = /p/.test(c.args.join('')), root = c.cred.user === 'root'; c.out(`State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port${p ? '  Process' : ''}\n`); for (const l of c.m.listening()) { const s = c.m.services.get(l.name)!; c.out(`LISTEN  0       511  ${`${l.addr}:${l.port}`.padStart(20)}         0.0.0.0:*   ${p && root ? ` users:(("${s.cmd.split(/[\s:]/)[0].split('/').pop()}",pid=${s.pid},fd=6))` : ''}`.trimEnd() + '\n'); } }, [['sudo ss -ltnp', 'open ports and the program behind each one']]);
add('ping', G.net, 'can I reach another computer', c => { const h = c.args.filter((a, i) => a[0] !== '-' && !/^-[cwi]$/.test(c.args[i - 1] ?? ''))[0]; if (!h) throw new Stop('ping: usage error: Destination address required\n', 1); if (!isHere(c.m, h)) throw new Stop(`ping: ${h}: Temporary failure in name resolution\n(The game has no internet. Only this server answers.)\n`, 2); c.out(`PING ${h} (127.0.0.1) 56(84) bytes of data.\n` + [1, 2, 3].map(i => `64 bytes from ${h} (127.0.0.1): icmp_seq=${i} ttl=64 time=0.0${30 + i} ms\n`).join('') + `\n--- ${h} ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss\n`); });
add('nginx', G.net, 'the web server program (use -t to check its settings)', c => {
  if (c.args[0] === '-v') { c.err('nginx version: nginx/1.24.0 (Ubuntu)\n'); return 0; }
  const t = c.args[0] === '-t', re = c.args[0] === '-s' && c.args[1] === 'reload'; if (!t && !re) throw new Stop('nginx: the game has nginx -t and nginx -s reload. Start it with systemctl.\n');
  if (c.cred.user !== 'root') throw new Stop(`nginx: [warn] the "user" directive makes sense only if the master process runs with super-user privileges\nnginx: [emerg] open() "/run/nginx.pid" failed (13: Permission denied)\nnginx: configuration file /etc/nginx/nginx.conf test failed\n`);
  const r = nginxConfig(c.m); if (r.error) { c.err(r.error + '\nnginx: configuration file /etc/nginx/nginx.conf test failed\n'); return 1; }
  if (t) { c.err('nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n'); return 0; }
  const s = c.m.services.get('nginx')!; if (s.active !== 'active') throw new Stop('nginx: [error] invalid PID number "" in "/run/nginx.pid"\n'); s.reload!(c.m, s);
}, [['sudo nginx -t', 'are the settings valid, and if not, which line']]);

// ---------------------------------------------------------------- databases and backups
/** Try to sign in to the database. Returns the error text, or null if it worked. */
export function dbLogin(m: Machine, o: { role: string; tcp: boolean; password: string | null; os: string }): string | null {
  const where = o.tcp ? 'connection to server at "localhost" (127.0.0.1), port 5432 failed' : 'connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed', s = m.services.get('postgresql');
  if (!m.db || !s || s.active !== 'active') return where + (o.tcp ? ': Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?' : ': No such file or directory\n\tIs the server running locally and accepting connections on that socket?');
  const log = (x: string) => m.append(s, '/var/log/postgresql/postgresql-16-main.log', `${fmt.ymd(m.now())} ${fmt.hms(m.now())} UTC [${s.pid + 40}] ${o.role}@${m.db!.name} ${x}`), r = m.db.roles.get(o.role);
  if (o.tcp) { if (o.password === null) return where + ': fe_sendauth: no password supplied'; if (!r || r.password !== o.password) { log(`FATAL:  password authentication failed for user "${o.role}"`); return `${where}: FATAL:  password authentication failed for user "${o.role}"`; } return null; }
  if (o.os !== o.role) { log(`FATAL:  Peer authentication failed for user "${o.role}"`); return `${where}: FATAL:  Peer authentication failed for user "${o.role}"`; }
  return r ? null : `${where}: FATAL:  role "${o.role}" does not exist`;
}
function pgPass(c: Ctx, db: string, role: string): string | null {
  if (c.sh.env.PGPASSWORD) return c.sh.env.PGPASSWORD;
  const p = c.m.users.get(c.cred.user)!.home + '/.pgpass', d = c.m.disk; if (!d.exists(p, c.cred)) return null;
  const n = d.node(p, c.cred); if (n.mode & 0o077) { c.err(`WARNING: password file "${p}" has group or world access; permissions should be u=rw (0600) or less\n`); return null; }
  if (!d.can(n, c.cred, 4)) return null;
  for (const l of lines(n.content)) { const f = l.split(':'); if (f.length >= 5 && [['localhost', f[0]], ['5432', f[1]], [db, f[2]], [role, f[3]]].every(([a, b]) => b === '*' || a === b)) return f.slice(4).join(':'); }
  return null;
}
const dbMeta = (m: Machine, q: string): string | null => {
  const db = m.db!; let x: RegExpExecArray | null;
  if (/^\\(dt|d)\s*$/.test(q)) return formatResult({ cols: ['Schema', 'Name', 'Type', 'Owner'], rows: [...db.tables.keys()].map(t => ['public', t, 'table', 'shop']) });
  if ((x = /^\\d\s+(\w+)/.exec(q))) { const t = db.tables.get(x[1]); return t ? formatResult({ cols: ['Column', 'Type'], rows: t.cols.map((n, i) => [n, t.types[i]]) }) : `Did not find any relation named "${x[1]}".\n`; }
  if (/^\\du/.test(q)) return formatResult({ cols: ['Role name', 'Attributes'], rows: [...db.roles].map(([n, r]) => [n, r.superuser ? 'Superuser' : r.write ? '' : 'read only']) });
  if (/^\\l/.test(q)) return formatResult({ cols: ['Name', 'Owner'], rows: [[db.name, 'shop'], ['postgres', 'postgres']] });
  if (/^\\(\?|h)/.test(q)) return '\\dt  list tables\n\\d NAME  columns of a table\n\\du  list users\n\\l  list databases\n\\q  leave\nSQL: SELECT, INSERT, UPDATE, DELETE, ALTER ROLE ... PASSWORD. End each one with ;\n';
  if (/^\\c/.test(q)) return `You are now connected to database "${db.name}".\n`;
  return q[0] === '\\' ? `invalid command ${q.split(' ')[0]}\nTry \\? for help.\n` : null;
};
add('psql', G.data, 'look inside the PostgreSQL database', c => {
  const o = opts(c, 'psql', 'lwWtAq', 'UhdcpP', { command: 'c', username: 'U', host: 'h', dbname: 'd' }), role = o.val('U') ?? o.rest[1] ?? c.cred.user, db = o.val('d') ?? o.rest[0] ?? role, tcp = !!o.val('h') && !o.val('h')!.startsWith('/');
  let pass = tcp ? pgPass(c, db, role) : null; if (tcp && pass === null && c.tty && !o.has('w') && c.m.isUp('postgresql')) throw new Stop(`psql: the game can't ask for a password here. Try: PGPASSWORD='the password' psql ${c.args.join(' ')}\n`, 2);
  const why = dbLogin(c.m, { role, tcp, password: pass, os: c.cred.user }); if (why) throw new Stop(`psql: error: ${why}\n`, 2);
  const m = c.m; if (db !== m.db!.name && db !== 'postgres') throw new Stop(`psql: error: connection to server failed: FATAL:  database "${db}" does not exist\n(Databases here: postgres, ${m.db!.name})\n`, 2);
  const alive = () => (m.isUp('postgresql') ? null : 'FATAL:  terminating connection due to administrator command\nserver closed the connection unexpectedly\n');
  const run = (q: string): string => { const dead = alive(); if (dead) return dead; const s = dbMeta(m, q.trim()); if (s !== null) return s; if (db === 'postgres' && /\b(from|into|update)\s+(?!pg_)\w/i.test(q)) { const t = /\b(?:from|into|update)\s+(?:public\.)?(\w+)/i.exec(q)![1]; return `ERROR:  relation "${t}" does not exist\n(You're in the "postgres" database. Try: \\c ${m.db!.name})\n`; } return q.split(';').filter(x => x.trim()).map(x => formatResult(m.db!.run(x, role))).join(''); };
  if (o.has('l')) { c.out(dbMeta(m, '\\l')!); return 0; }
  const q = o.val('c') ?? (c.stdin || undefined); if (q !== undefined) { const r = run(q); (r.startsWith('ERROR') ? c.err : c.out)(r); return r.startsWith('ERROR') ? 1 : 0; }
  let name = db; c.out(`psql (16.6)\nType "help" for help.\n\n`);
  c.ask({ kind: 'psql', prompt: `${name}=${m.db!.roles.get(role)!.superuser ? '#' : '>'} `, run: s => { if (/^\\c\s+(\w+)/.test(s)) name = /^\\c\s+(\w+)/.exec(s)![1]; if (name === m.db!.name && db === 'postgres' && !s.startsWith('\\')) { const dead = alive(); return dead ?? s.split(';').filter(x => x.trim()).map(x => formatResult(m.db!.run(x, role))).join(''); } return run(s); } });
}, [['sudo -u postgres psql', 'open the database as its administrator'], ['sudo -u postgres psql -d shopdb -c "SELECT count(*) FROM orders"', 'ask one question'], ['\\dt  \\d orders  \\q', 'inside psql: tables, columns, leave']]);
add('pg_dump', G.data, 'write a copy of a database', c => {
  const o = opts(c, 'pg_dump', 'w', 'Uhdfp', { file: 'f' }), role = o.val('U') ?? c.cred.user, db = o.val('d') ?? o.rest[0] ?? role, tcp = !!o.val('h');
  const why = dbLogin(c.m, { role, tcp, password: tcp ? pgPass(c, db, role) : null, os: c.cred.user }); if (why) throw new Stop(`pg_dump: error: ${why}\n`, 1);
  if (db !== c.m.db!.name) throw new Stop(`pg_dump: error: connection to server failed: FATAL:  database "${db}" does not exist\n`); const t = c.m.db!.dump(); if (o.val('f')) c.m.disk.write(c.path(o.val('f')!), t, c.cred); else c.out(t);
}, [['sudo -u postgres pg_dump shopdb > copy.sql', 'save a copy']]);
add('gzip', G.data, 'pack a file smaller', c => { const o = opts(c, 'gzip', 'kdc9f'); if (o.has('d')) return commands.gunzip.run({ ...c, args: o.rest }); if (!o.rest.length) { c.out(GZ + (c.stdin ?? '')); return; } for (const f of o.rest) { const p = c.path(f), t = c.m.disk.read(p, c.cred); if (c.m.disk.node(p).bulk) throw new Stop(`gzip: ${f}: too big to pack in the game\n`); if (o.has('c')) { c.out(GZ + t); continue; } c.m.disk.write(p + '.gz', GZ + t, c.cred); if (!o.has('k')) c.m.disk.unlink(p, c.cred); } });
add('gunzip', G.data, 'unpack a .gz file', c => { const o = opts(c, 'gunzip', 'kc'); return inputs(c, 'gunzip', o.rest, (t, f) => { if (!t.startsWith(GZ)) throw new Stop(`gzip: ${f || 'stdin'}: not in gzip format\n`); if (!f || o.has('c')) c.out(t.slice(2)); else { c.m.disk.write(c.path(f).replace(/\.gz$/, ''), t.slice(2), c.cred); if (!o.has('k')) c.m.disk.unlink(c.path(f), c.cred); } }); });
add('zcat', G.data, 'read a .gz file without unpacking it', c => inputs(c, 'zcat', c.args, (t, f) => { if (!t.startsWith(GZ)) throw new Stop(`gzip: ${f}: not in gzip format\n`); c.out(t.slice(2)); }), [['sudo zcat backup.sql.gz | head', 'look at the start of a backup']]);

// ---------------------------------------------------------------- the shell
add('help', G.shell, 'every command in the game', c => { for (const g of Object.values(G)) { c.out(`\n${C.b}${g}${C.x}\n`); for (const [n, x] of Object.entries(commands)) if (x.group === g && !['more', 'zgrep', 'netstat', 'killall', 'logout'].includes(n)) c.out(`  ${n.padEnd(11)} ${x.what}\n`); } c.out('\nman NAME shows examples. Tab finishes names for you, and the up arrow brings back old commands.\n'); }, [], true);
add('man', G.shell, 'examples for one command', c => { const n = c.args[0], x = commands[n]; if (!n) { c.out('What manual page do you want?\nFor example, try: man ls\n'); return 1; } if (!x) { c.err(`No manual entry for ${n}\n`); return 16; } c.out(`${C.b}${n}${C.x}: ${x.what}\n${x.eg?.length ? '\n' + x.eg.map(([a, b]) => `  ${C.ok}${a}${C.x}\n      ${b}\n`).join('') : ''}`); }, [], true);
add('history', G.shell, 'what you typed before', c => c.sh.history.forEach((h, i) => c.out(`${String(i + 1).padStart(5)}  ${h}\n`)), [], true);
add('clear', G.shell, 'empty the screen', c => c.ask({ kind: 'clear' }));
add('exit logout', G.shell, 'leave (or go back to the user you were before)', c => { const s = c.sh.stack.pop(); if (s) { c.sh.user = s.user; c.sh.cwd = s.cwd; c.sh.env = s.env; } else c.ask({ kind: 'exit' }); }, [], true);
add('which type', G.shell, 'where a command lives', c => { let code = 0; for (const n of c.args) if (commands[n]?.builtin) c.out(`${n} is a shell builtin\n`); else if (commands[n]) c.out(`/usr/bin/${n}\n`); else code = 1; return code; });
add('env', G.shell, 'the shell\'s variables', c => Object.entries(c.sh.env).forEach(([k, v]) => c.out(`${k}=${v}\n`)));
add('export', G.shell, 'set a variable', c => { for (const a of c.args) { const [k, v] = a.split(/=(.*)/s); if (v !== undefined) c.sh.env[k] = v; } }, [], true);
add('unset', G.shell, 'remove a variable', c => { for (const a of c.args) delete c.sh.env[a]; }, [], true);
add('true', G.shell, 'do nothing, successfully', () => 0, [], true);
add('false', G.shell, 'do nothing, and fail', () => 1, [], true);

for (const x of Object.values(commands)) x.run = wrap(x.run);
