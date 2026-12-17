// Reads nginx config the way nginx does, with the same complaints when it's wrong.
import { FsError, normalize } from './fs.ts';
import type { Machine } from './machine.ts';
import { globRe } from './shell.ts';

export interface Directive { name: string; args: string[]; kids?: Directive[]; file: string; line: number }
export interface Site { listen: number; names: string[]; root: string; proxy: string; locations: { path: string; proxy: string; root: string }[] }
/** name: [fewest words, most words, is it a { block }] */
const KNOWN: Record<string, [number, number, boolean?]> = {
  user: [1, 2], worker_processes: [1, 1], pid: [1, 1], include: [1, 1], events: [0, 0, true], http: [0, 0, true], server: [0, 0, true], location: [1, 2, true],
  upstream: [1, 1, true], worker_connections: [1, 1], sendfile: [1, 1], tcp_nopush: [1, 1], types_hash_max_size: [1, 1], default_type: [1, 1], access_log: [1, 9], error_log: [1, 2],
  gzip: [1, 1], listen: [1, 9], server_name: [1, 99], root: [1, 1], index: [1, 99], client_max_body_size: [1, 1], proxy_pass: [1, 1], proxy_set_header: [2, 2],
  proxy_read_timeout: [1, 1], proxy_connect_timeout: [1, 1], try_files: [2, 99], return: [1, 2], expires: [1, 2], add_header: [2, 3], keepalive_timeout: [1, 2], server_tokens: [1, 1], error_page: [2, 99],
};
class Emerg extends Error {}

export function nginxConfig(m: Machine): { sites: Site[]; error: string | null } {
  const d = m.disk, fail = (msg: string, file: string, line: number): never => { throw new Emerg(`${msg} in ${file}:${line}`); };
  const load = (file: string, block: string, from?: { file: string; line: number }): Directive[] => {
    let text = '';
    try { text = d.read(file); } catch (e) { throw new Emerg(`open() "${file}" failed (${(e as FsError).code === 'ENOENT' ? 2 : 13}: ${(e as Error).message})${from ? ` in ${from.file}:${from.line}` : ''}`); }
    const toks: { v: string; line: number; q: boolean }[] = []; let line = 1;
    for (let i = 0; i < text.length;) {
      const c = text[i];
      if (c === '\n') { line++; i++; } else if (/\s/.test(c)) i++;
      else if (c === '#') { while (i < text.length && text[i] !== '\n') i++; }
      else if (';{}'.includes(c)) { toks.push({ v: c, line, q: false }); i++; }
      else if (c === '"' || c === "'") { let j = i + 1; const at = line; while (j < text.length && text[j] !== c) { if (text[j] === '\n') line++; j++; } toks.push({ v: text.slice(i + 1, j), line: at, q: true }); i = j + 1; }
      else { let j = i; while (j < text.length && !/[\s;{}]/.test(text[j])) j++; toks.push({ v: text.slice(i, j), line, q: false }); i = j; }
    }
    let i = 0;
    const body = (depth: number): Directive[] => {
      const out: Directive[] = [];
      while (true) {
        const t = toks[i];
        if (!t) { if (depth) fail('unexpected end of file, expecting "}"', file, line); return out; }
        if (!t.q && t.v === '}') { if (!depth) fail('unexpected "}"', file, t.line); i++; return out; }
        if (!t.q && (t.v === ';' || t.v === '{')) fail(`unexpected "${t.v}"`, file, t.line);
        const words: string[] = []; let e = toks[i];
        while (e && (e.q || !';{}'.includes(e.v))) { words.push(e.v); e = toks[++i]; }
        if (!e) fail('unexpected end of file, expecting ";" or "}"', file, line);
        if (e.v === '}') fail('unexpected "}"', file, e.line);
        i++;
        const [name, ...args] = words, k = KNOWN[name];
        if (!k) fail(`unknown directive "${name}"`, file, e.line);
        if (!!k[2] !== (e.v === '{')) fail(k[2] ? `directive "${name}" has no opening "{"` : `directive "${name}" is not terminated by ";"`, file, e.line);
        if (args.length < k[0] || args.length > k[1]) fail(`invalid number of arguments in "${name}" directive`, file, e.line);
        if (name === 'listen') {
          const port = /^(?:.*:)?(\d+)$/.exec(args[0]);
          if (!port || +port[1] < 1 || +port[1] > 65535) fail(`invalid port in "${args[0]}" of the "listen" directive`, file, e.line);
          const odd = args.slice(1).find(a => !['default_server', 'ssl', 'http2', 'reuseport'].includes(a));
          if (odd) fail(`invalid parameter "${odd}"`, file, e.line);
        }
        if (name === 'proxy_pass' && !/^https?:\/\//.test(args[0])) fail('invalid URL prefix', file, e.line);
        if (name === 'proxy_pass' && !/^https?:\/\/(localhost|[\d.]+|\[::1\])(:\d+)?(\/|$)/.test(args[0])) fail(`host not found in upstream "${args[0].replace(/^https?:\/\//, '').split(/[:/]/)[0]}"`, file, e.line);
        if (name === 'include') {
          const p = normalize(args[0], '/etc/nginx');
          if (/[*?]/.test(p)) {
            const dir = p.slice(0, p.lastIndexOf('/')), re = globRe(p.slice(dir.length + 1));
            try { for (const [n] of d.list(dir)) if (re.test(n)) out.push(...load(dir + '/' + n, block, { file, line: e.line })); } catch (x) { if (x instanceof Emerg) throw x; }
          } else if (p !== '/etc/nginx/mime.types' || !d.exists(p)) out.push(...load(p, block, { file, line: e.line }));
          continue;
        }
        out.push({ name, args, file, line: e.line, kids: k[2] ? body(depth + 1) : undefined });
      }
    };
    return body(0);
  };
  try {
    const top = load('/etc/nginx/nginx.conf', 'main');
    if (!top.some(x => x.name === 'events')) throw new Emerg('no "events" section in configuration');
    const sites: Site[] = [];
    const get = (k: Directive[], n: string) => k.find(x => x.name === n)?.args[0] ?? '';
    for (const h of top.filter(x => x.name === 'http')) for (const s of h.kids!.filter(x => x.name === 'server')) {
      const k = s.kids!;
      sites.push({ listen: Number((get(k, 'listen') || '80').split(':').pop()), names: k.filter(x => x.name === 'server_name').flatMap(x => x.args), root: get(k, 'root'), proxy: '',
        locations: k.filter(x => x.name === 'location').map(l => ({ path: l.args[l.args.length - 1], proxy: get(l.kids!, 'proxy_pass'), root: get(l.kids!, 'root') || get(k, 'root') })) });
    }
    return { sites, error: null };
  } catch (e) {
    if (e instanceof Emerg) return { sites: [], error: `nginx: [emerg] ${e.message}` };
    throw e;
  }
}
