// The shell: reads a line the way bash does (quotes, $variables, pipes, redirects, && and ||) and runs it.
import { FsError, normalize, ROOT, type Cred } from './fs.ts';
import type { Machine } from './machine.ts';
import { commands, REAL_BUT_MISSING } from './commands.ts';

/** Things only the terminal window can do. */
export type TtyAsk =
  | { kind: 'edit'; path: string; text: string; isNew: boolean; locked: boolean; save: (path: string, text: string) => string | null }
  | { kind: 'pager'; text: string; title: string }
  | { kind: 'follow'; poll: () => string }
  | { kind: 'psql'; prompt: string; run: (sql: string) => string }
  | { kind: 'clear' } | { kind: 'exit' };

export interface Ctx {
  m: Machine; sh: Shell; args: string[]; stdin: string | null; tty: boolean; cred: Cred;
  out(s: string): void; err(s: string): void; path(p: string): string; ask(a: TtyAsk): void;
}
export interface IO { out(s: string): void; err(s: string): void; ask?(a: TtyAsk): void }
type Seg = { q: '' | '"' | "'"; s: string };
type Tok = { w: Seg[] } | { op: string };
interface Cmd { words: Seg[][]; redir: { fd: 1 | 2 | 0; op: '>' | '>>' | '<' | '&1' | '&2'; to?: Seg[] }[] }
interface Pipe { before: ';' | '&&' | '||'; cmds: Cmd[] }
class ShellError extends Error {}
const KEYWORDS = new Set(['if', 'then', 'fi', 'for', 'while', 'do', 'done', 'case', 'function', 'else', 'until', '[[', '((', '{']);

function closeParen(s: string, i: number): number {
  let d = 1, q = '';
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = ''; } else if (c === "'" || c === '"') q = c; else if (c === '(') d++; else if (c === ')' && --d === 0) return i;
  }
  throw new ShellError("unexpected EOF while looking for matching `)'");
}
function lex(line: string): Tok[] {
  const out: Tok[] = []; let w: Seg[] | null = null;
  const add = (q: Seg['q'], s: string) => { w ??= []; const l = w[w.length - 1]; if (l && l.q === q && q === '') l.s += s; else w.push({ q, s }); };
  const done = () => { if (w) { out.push({ w }); w = null; } };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === ' ' || c === '\t' || c === '\n') { done(); continue; }
    if (c === '#' && !w) break;
    if (c === '\\') { add("'", line[++i] ?? ''); continue; }
    if (c === "'") { const e = line.indexOf("'", i + 1); if (e < 0) throw new ShellError("unexpected EOF while looking for matching `''"); add("'", line.slice(i + 1, e)); i = e; continue; }
    if (c === '"') {
      let s = ''; let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === '\\' && '"\\$`'.includes(line[j + 1])) { if (s) add('"', s); s = ''; add("'", line[++j]); }
        else if (line[j] === '$' && line[j + 1] === '(') { const e = closeParen(line, j + 2); s += line.slice(j, e + 1); j = e; }
        else s += line[j];
      }
      if (j >= line.length) throw new ShellError("unexpected EOF while looking for matching `\"'");
      add('"', s); i = j; continue;
    }
    if (c === '$' && line[i + 1] === '(') { const e = closeParen(line, i + 2); add('', line.slice(i, e + 1)); i = e; continue; }
    if (c === '`') { const e = line.indexOf('`', i + 1); if (e < 0) throw new ShellError("unexpected EOF while looking for matching ``'"); add('', '$(' + line.slice(i + 1, e) + ')'); i = e; continue; }
    const rest = line.slice(i);
    const m = /^(2>&1|1>&2|>&2|2>>|2>|1>>|1>|&>|&&|\|\||>>|[|;<>&()])/.exec(rest);
    if (m && !(/^[12]/.test(m[0]) && w)) { done(); out.push({ op: m[0] }); i += m[0].length - 1; continue; }
    add('', c);
  }
  done();
  return out;
}
function parse(line: string): Pipe[] {
  const t = lex(line), out: Pipe[] = [];
  let pipe: Pipe = { before: ';', cmds: [] }, cmd: Cmd = { words: [], redir: [] };
  const near = (x?: string) => new ShellError(`syntax error near unexpected token \`${x ?? 'newline'}'`);
  const endCmd = (op?: string) => { if (!cmd.words.length && !cmd.redir.length) throw near(op); pipe.cmds.push(cmd); cmd = { words: [], redir: [] }; };
  const endPipe = (op: string, next: Pipe['before']) => { endCmd(op); out.push(pipe); pipe = { before: next, cmds: [] }; };
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if ('w' in x) { cmd.words.push(x.w); continue; }
    switch (x.op) {
      case '|': endCmd('|'); break;
      case ';': endPipe(';', ';'); break;
      case '&&': case '||': endPipe(x.op, x.op); break;
      case '&': throw new ShellError("running things in the background with & isn't in the game");
      case '(': case ')': throw near(x.op);
      case '2>&1': cmd.redir.push({ fd: 2, op: '&1' }); break;
      case '1>&2': case '>&2': cmd.redir.push({ fd: 1, op: '&2' }); break;
      default: {
        const to = t[++i]; if (!to || !('w' in to)) throw near(to && 'op' in to ? to.op : undefined);
        const both = x.op === '&>';
        cmd.redir.push({ fd: x.op === '<' ? 0 : x.op[0] === '2' ? 2 : 1, op: x.op === '<' ? '<' : x.op.endsWith('>>') ? '>>' : '>', to: to.w });
        if (both) cmd.redir.push({ fd: 2, op: '&1' });
      }
    }
  }
  if (cmd.words.length || cmd.redir.length || pipe.cmds.length) endPipe('newline', ';');
  else if (out.length && pipe.before !== ';') throw near();
  return out;
}
export function globRe(g: string): RegExp {
  let r = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') r += '.*'; else if (c === '?') r += '.';
    else if (c === '[' && g.indexOf(']', i + 2) > 0) { const e = g.indexOf(']', i + 2); r += '[' + g.slice(i + 1, e).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = e; }
    else r += c.replace(/[.+^${}()|\\[\]]/g, '\\$&');
  }
  return new RegExp('^' + r + '$', 's');
}

export class Shell {
  m: Machine; cwd: string; env: Record<string, string>; last = 0; history: string[] = [];
  stack: { user: string; cwd: string; env: Record<string, string> }[] = [];
  user: string;
  /** Set by su and sudo -i: who to become once this line is finished. */
  pending: string | null = null;
  private depth = 0;
  constructor(m: Machine, user: string) {
    this.m = m; this.user = user; this.env = {}; this.cwd = '/';
    this.login(user);
  }
  login(user: string) {
    const u = this.m.users.get(user)!;
    this.user = user; this.cwd = this.m.disk.exists(u.home, this.m.cred(user)) ? u.home : '/';
    this.env = { HOME: u.home, USER: user, LOGNAME: user, SHELL: u.shell, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', PWD: this.cwd, LANG: 'C.UTF-8', TERM: 'xterm-256color' };
  }
  get cred(): Cred { return this.m.cred(this.user); }
  prompt(): { who: string; where: string; end: string } {
    const h = this.env.HOME;
    return { who: `${this.user}@${this.m.hostname}`, where: this.cwd === h ? '~' : this.cwd.startsWith(h + '/') ? '~' + this.cwd.slice(h.length) : this.cwd, end: this.user === 'root' ? '#' : '$' };
  }
  /** Run something as another user, then come back. */
  as<T>(user: string, f: () => T): T { const was = this.user; this.user = user; try { return f(); } finally { if (this.user === user) this.user = was; } }

  private expandText(s: string, io: IO): string {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] !== '$') { out += s[i]; continue; }
      if (s[i + 1] === '(') { const e = closeParen(s, i + 2); out += this.capture(s.slice(i + 2, e), io).replace(/\n+$/, ''); i = e; continue; }
      const m = /^\$(?:\{(\w+)\}|(\w+)|(\?)|(\$))/.exec(s.slice(i));
      if (!m) { out += '$'; continue; }
      out += m[3] ? String(this.last) : m[4] ? '4242' : this.env[m[1] ?? m[2]] ?? '';
      i += m[0].length - 1;
    }
    return out;
  }
  capture(line: string, io: IO): string { let s = ''; this.exec(line, { out: x => (s += x), err: io.err }); return s; }
  private expand(w: Seg[], io: IO, glob = true): string[] {
    let parts: { s: string; live: boolean }[][] = [[]]; let any = false;
    w.forEach((g, n) => {
      if (g.q) { any = true; parts[parts.length - 1].push({ s: g.q === "'" ? g.s : this.expandText(g.s, io), live: false }); return; }
      let s = g.s;
      if (n === 0 && /^~(\/|$)/.test(s)) s = this.env.HOME + s.slice(1);
      else if (n === 0) { const t = /^~([\w-]+)(?=\/|$)/.exec(s); const u = t && this.m.users.get(t[1]); if (u) s = u.home + s.slice(t[0].length); }
      const had = s.includes('$'); s = this.expandText(s, io);
      const bits = had ? s.split(/\s+/) : [s];
      bits.forEach((b, j) => { if (j) parts.push([]); if (b) parts[parts.length - 1].push({ s: b, live: true }); });
    });
    const out: string[] = [];
    for (const p of parts) {
      if (!p.length && !any) continue;
      const text = p.map(x => x.s).join('');
      if (glob && p.some(x => x.live && /[*?[]/.test(x.s))) {
        const pat = p.map(x => (x.live ? x.s : x.s.replace(/[*?[\]]/g, '[$&]'))).join('');
        const hits = this.glob(pat); if (hits.length) { out.push(...hits); continue; }
      }
      if (text || any) out.push(text);
    }
    return out;
  }
  glob(pat: string): string[] {
    const abs = pat.startsWith('/'); const parts = pat.split('/').filter(Boolean);
    let at = [abs ? '' : '.'];
    parts.forEach((part, i) => {
      const next: string[] = [];
      for (const base of at) {
        const full = (n: string) => (base === '.' && !abs ? n : base + '/' + n);
        if (!/[*?[]/.test(part)) { if (this.m.disk.exists(normalize(full(part) || '/', this.cwd), this.cred, false)) next.push(full(part)); continue; }
        const re = globRe(part);
        try {
          for (const [n, node] of this.m.disk.list(normalize(base || '/', this.cwd), this.cred))
            if (re.test(n) && (!n.startsWith('.') || part.startsWith('.')) && (i === parts.length - 1 || node.kind !== 'file')) next.push(full(n));
        } catch { /* can't look in there: no matches, like bash */ }
      }
      at = next;
    });
    return at;
  }

  /** Run one line. Returns the exit code. */
  exec(line: string, io: IO): number {
    if (++this.depth > 12) { this.depth--; io.err('bash: too many levels\n'); return 1; }
    try {
      for (const p of parse(line)) {
        if (p.before === '&&' && this.last !== 0) continue;
        if (p.before === '||' && this.last === 0) continue;
        this.last = this.pipeline(p.cmds, io);
      }
    } catch (e) {
      if (!(e instanceof ShellError)) throw e;
      io.err(`-bash: ${e.message}\n`); this.last = 2;
    } finally { this.depth--; }
    if (this.depth === 0 && this.pending) {
      this.stack.push({ user: this.user, cwd: this.cwd, env: { ...this.env } });
      const cols = this.env.COLUMNS; this.login(this.pending); if (cols) this.env.COLUMNS = cols; this.pending = null;
    }
    return this.last;
  }
  pipefail = false;
  private pipeline(cmds: Cmd[], io: IO): number {
    let stdin: string | null = null, code = 0, worst = 0;
    cmds.forEach((c, i) => {
      let buf = ''; const lastOne = i === cmds.length - 1;
      code = this.simple(c, stdin, { out: lastOne ? io.out : s => (buf += s), err: io.err, ask: lastOne ? io.ask : undefined });
      if (code) worst = code;
      stdin = buf;
    });
    return this.pipefail ? worst : code;
  }
  private simple(c: Cmd, stdin: string | null, io: IO): number {
    const first = c.words[0]?.[0];
    if (first && !first.q && KEYWORDS.has(first.s)) throw new ShellError(`"${first.s}" is real bash, but the game's shell doesn't have it`);
    const set: [string, string][] = []; let i = 0;
    for (; i < c.words.length; i++) {
      const w = c.words[i], m = !w[0].q && /^([A-Za-z_]\w*)=/.exec(w[0].s);
      if (!m) break;
      set.push([m[1], this.expand([{ q: '' as const, s: w[0].s.slice(m[0].length) }, ...w.slice(1)].filter(g => g.s || g.q), io, false).join(' ')]);
    }
    const argv = c.words.slice(i).flatMap(w => this.expand(w, io));
    let out = io.out, err = io.err, ask = io.ask;
    const { disk } = this.m, me = this.cred;
    for (const r of c.redir) {
      if (r.op === '&1') { err = out; continue; }
      if (r.op === '&2') { out = err; ask = undefined; continue; }
      const name = this.expand(r.to!, io)[0] ?? '', p = normalize(name, this.cwd);
      try {
        if (r.fd === 0) { stdin = disk.read(p, me); continue; }
        if (p === '/dev/null') { if (r.fd === 1) { out = () => {}; ask = undefined; } else err = () => {}; continue; }
        disk.write(p, '', me, r.op === '>>');
        const to = (s: string) => { try { disk.write(p, s, me, true); } catch (e) { io.err(`-bash: write error: ${(e as Error).message}\n`); } };
        if (r.fd === 1) { out = to; ask = undefined; } else err = to;
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        io.err(`-bash: ${name}: ${e.message}\n`); return 1;
      }
    }
    if (!argv.length) { for (const [k, v] of set) this.env[k] = v; return 0; }
    const was = { ...this.env };
    for (const [k, v] of set) this.env[k] = v;
    try { return this.run(argv, stdin, { out, err, ask }); }
    finally { if (set.length) for (const [k] of set) { if (k in was) this.env[k] = was[k]; else delete this.env[k]; } }
  }
  /** Find and run one command with its words already worked out. */
  run(argv: string[], stdin: string | null, io: IO): number {
    const { disk } = this.m, me = this.cred; let name = argv[0];
    if (name.includes('/')) {
      const p = normalize(name, this.cwd);
      try {
        const n = disk.node(p, me);
        if (n.kind === 'dir') { io.err(`-bash: ${name}: Is a directory\n`); return 126; }
        if (!disk.can(n, me, 1)) { io.err(`-bash: ${name}: Permission denied\n`); return 126; }
        if (!n.content.startsWith('\x7fELF')) {
          if (!disk.can(n, me, 4)) { io.err(`-bash: ${name}: Permission denied\n`); return 126; }
          return this.script(n.content, argv, io);
        }
        name = p.split('/').pop()!;
      } catch (e) { io.err(`-bash: ${name}: ${(e as Error).message}\n`); return 127; }
    } else {
      const c = commands[name];
      const gone = c && !c.builtin && !disk.exists('/usr/bin/' + name, ROOT);
      if (!c || gone) {
        if (!gone && REAL_BUT_MISSING.has(name)) io.err(`${name}: that's a real command, but it isn't in this game. Type "help" to see what is.\n`);
        else io.err(`${name}: command not found\n`);
        return 127;
      }
    }
    const c = commands[name];
    if (!c) { io.err(`-bash: ${name}: can't run this in the game\n`); return 126; }
    const ctx: Ctx = {
      m: this.m, sh: this, args: argv.slice(1), stdin, tty: !!io.ask, cred: me, out: io.out, err: io.err,
      path: p => normalize(p, this.cwd), ask: a => { if (io.ask) io.ask(a); else io.err(`${name}: needs a terminal window\n`); },
    };
    try { return c.run(ctx) ?? 0; } catch (e) {
      if (!(e instanceof FsError)) throw e;
      io.err(`${name}: ${e.message}\n`); return 1;
    }
  }
  /** Run a script file line by line. Simple scripts only: no if, for or functions. */
  script(text: string, argv: string[], io: IO): number {
    const env = { ...this.env }, cwd = this.cwd, pf = this.pipefail; let stopOnError = false, code = 0;
    this.pipefail = false;
    const quiet: IO = { out: io.out, err: s => io.err(s.replace(/^-bash:/, argv[0] + ':')) };
    for (const line of text.replace(/\\\n/g, ' ').split('\n')) {
      const t = line.trim(); if (!t || t.startsWith('#')) continue;
      const s = /^set\s+(.+)$/.exec(t);
      if (s) { if (/-\w*e/.test(s[1])) stopOnError = true; if (/pipefail/.test(s[1])) this.pipefail = true; continue; }
      const x = /^exit(?:\s+(\d+))?$/.exec(t); if (x) { code = x[1] ? Number(x[1]) : code; break; }
      code = this.exec(line, quiet);
      if (code && stopOnError) break;
    }
    this.env = env; this.cwd = cwd; this.pipefail = pf;
    return code;
  }
  /** Tab completion: what could finish the word before the cursor. */
  complete(line: string): { from: number; options: string[] } {
    const word = /(?:^|[\s|;&<>])([^\s|;&<>]*)$/.exec(line)![1], from = line.length - word.length;
    const before = line.slice(0, from).trim();
    if (!word.includes('/') && (before === '' || /(\||&&|;|^sudo|\ssudo)$/.test(before)))
      return { from, options: Object.keys(commands).filter(n => n.startsWith(word)).sort().map(n => n + ' ') };
    const prev = before.split(/\s+/);
    if (prev.includes('systemctl') || (prev.includes('journalctl') && prev[prev.length - 1] === '-u')) {
      const verbs = ['status', 'start', 'stop', 'restart', 'reload', 'enable', 'disable', 'cat', 'list-units', 'is-active', 'is-enabled', 'reset-failed', 'daemon-reload'];
      const svc = [...this.m.services.keys()];
      const pool = prev.includes('systemctl') && !prev.some(p => verbs.includes(p)) ? verbs : svc;
      return { from, options: pool.filter(n => n.startsWith(word)).sort().map(n => n + ' ') };
    }
    const cut = word.lastIndexOf('/') + 1, dir = word.slice(0, cut), base = word.slice(cut);
    const open = dir.startsWith('~/') ? this.env.HOME + dir.slice(1) : dir || '.';
    try {
      return { from, options: this.m.disk.list(normalize(open, this.cwd), this.cred).filter(([n]) => n.startsWith(base) && (base.startsWith('.') || !n.startsWith('.')))
        .map(([n, node]) => dir + n.replace(/ /g, '\\ ') + (node.kind === 'dir' ? '/' : ' ')) };
    } catch { return { from, options: [] }; }
  }
}

/** Run the jobs in a cron file once, the way cron would. Returns how many jobs ran. */
export function runCron(m: Machine, path: string, owner?: string): number {
  let n = 0;
  for (const line of m.disk.read(path).split('\n')) {
    if (!line.trim() || line.trim().startsWith('#') || /^\s*\w+=/.test(line)) continue;
    const f = line.trim().split(/\s+/), take = owner ? 5 : 6;
    if (f.length <= take) continue;
    const user = owner ?? f[5];
    if (!m.users.has(user)) { m.log('cron', 'cron', `Error: bad username; while reading ${path}`, { bad: true }); continue; }
    const cmd = line.trim().replace(new RegExp(`^(\\S+\\s+){${take}}`), '');
    m.log('cron', 'CRON', `(${user}) CMD (${cmd})`);
    const sh = new Shell(m, user); sh.env.PATH = '/usr/bin:/bin';
    sh.exec(cmd, { out: () => {}, err: () => {} }); n++;
  }
  return n;
}
