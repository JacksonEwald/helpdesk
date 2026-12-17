// A small pretend PostgreSQL: roles with passwords, tables, and enough SQL to look around and fix things.
export type Cell = string | number | boolean | null;
export interface Table { cols: string[]; types: string[]; rows: Cell[][] }
export interface Result { cols?: string[]; rows?: Cell[][]; tag?: string; error?: string }

const KEY = new Set(['from', 'where', 'order', 'limit', 'and', 'by', 'set', 'values', 'group', 'join', 'or', 'having', 'offset', 'as', 'returning']);
type Tok = { t: 'word' | 'num' | 'str' | 'op'; v: string };
function lex(sql: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s+|--[^\n]*|'((?:[^']|'')*)'|"([^"]*)"|(\d+(?:\.\d+)?)|([A-Za-z_][\w.]*)|(<>|!=|<=|>=|[=<>(),*;+-])/gy;
  let at = 0;
  while (at < sql.length) {
    re.lastIndex = at;
    const m = re.exec(sql);
    if (!m) throw new Error(`syntax error at or near "${sql[at]}"`);
    at = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: 'str', v: m[1].replace(/''/g, "'") });
    else if (m[2] !== undefined) out.push({ t: 'word', v: m[2] });
    else if (m[3]) out.push({ t: 'num', v: m[3] });
    else if (m[4]) out.push({ t: 'word', v: m[4].toLowerCase().replace(/^public\./, '') });
    else if (m[5]) out.push({ t: 'op', v: m[5] });
  }
  return out;
}

export class Database {
  name: string;
  roles = new Map<string, { password: string; superuser: boolean; write: boolean }>();
  tables = new Map<string, Table>();
  /** Set by the machine: why a write can't happen right now (a full disk), or null. */
  blocked: () => string | null = () => null;
  now: () => number = () => Date.now();
  constructor(name: string) { this.name = name; }

  run(sql: string, role: string): Result {
    try { return this.exec(sql, role); } catch (e) { return { error: 'ERROR:  ' + (e as Error).message }; }
  }
  private exec(sql: string, role: string): Result {
    const k = lex(sql).filter(x => x.v !== ';' || x.t !== 'op');
    let i = 0;
    const peek = (v: string) => k[i] && k[i].t !== 'str' && k[i].v === v;
    const eat = (v: string) => (peek(v) ? (i++, true) : false);
    const bad = () => new Error(k[i] ? `syntax error at or near "${k[i].v}"` : 'syntax error at end of input');
    const need = (v: string) => { if (!eat(v)) throw bad(); };
    const word = () => { if (k[i]?.t !== 'word' || KEY.has(k[i].v)) throw bad(); return k[i++].v; };
    const value = (): Cell => {
      const neg = eat('-'); const x = k[i++];
      if (!x) throw new Error('syntax error at end of input');
      if (x.t === 'num') return neg ? -Number(x.v) : Number(x.v);
      if (x.t === 'str') return x.v;
      if (x.v === 'null') return null;
      if (x.v === 'true' || x.v === 'false') return x.v === 'true';
      if (x.v === 'now' && eat('(')) { need(')'); return new Date(this.now()).toISOString().slice(0, 19).replace('T', ' '); }
      i--; throw x.t === 'word' ? new Error(`column "${x.v}" does not exist`) : bad();
    };
    const table = () => { const n = word(); const t = this.tables.get(n); if (!t) throw new Error(`relation "${n}" does not exist`); return t; };
    const col = (t: Table, n: string) => { const c = t.cols.indexOf(n); if (c < 0) throw new Error(`column "${n}" does not exist`); return c; };
    const where = (t: Table): ((r: Cell[]) => boolean) => {
      if (!eat('where')) return () => true;
      const any: ((r: Cell[]) => boolean)[][] = [[]];
      do {
        const c = col(t, word());
        let f: (r: Cell[]) => boolean;
        if (eat('is')) { const no = eat('not'); need('null'); f = r => (r[c] === null) !== no; }
        else if (eat('like') || (peek('ilike') && i++)) {
          const ci = k[i - 1].v === 'ilike';
          const re = new RegExp('^' + String(value()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', ci ? 'is' : 's');
          f = r => re.test(String(r[c] ?? ''));
        } else {
          const op = k[i++]?.v; const v = value();
          const cmp = (x: Cell) => (typeof x === 'number' ? x - Number(v) : String(x) < String(v) ? -1 : String(x) > String(v) ? 1 : 0);
          const ops: Record<string, (n: number) => boolean> = { '=': n => n === 0, '<>': n => n !== 0, '!=': n => n !== 0, '<': n => n < 0, '>': n => n > 0, '<=': n => n <= 0, '>=': n => n >= 0 };
          if (!ops[op]) { i -= 2; throw bad(); }
          f = r => r[c] !== null && ops[op](cmp(r[c]));
        }
        any[any.length - 1].push(f);
        if (eat('or')) { any.push([]); continue; }
        if (!eat('and')) break;
      } while (true);
      return r => any.some(all => all.every(f => f(r)));
    };
    const end = () => { if (i < k.length) throw (['group', 'join', 'having'].includes(k[i].v) ? new Error(`"${k[i].v.toUpperCase()}" is real SQL, but this game's database doesn't have it`) : bad()); };
    const mayWrite = () => {
      const r = this.roles.get(role);
      if (!r?.superuser && !r?.write) throw new Error('permission denied for table');
      const why = this.blocked(); if (why) throw new Error(why);
    };

    if (!k.length) return {};
    if (eat('select')) {
      const want: { col?: string; fn?: string }[] = [];
      do {
        if (eat('*')) want.push({ col: '*' });
        else {
          const w = k[i]?.t === 'num' ? (i++, '1') : word();
          if (eat('(')) { const a = eat('*') ? '*' : peek(')') ? '' : word(); need(')'); want.push({ fn: w, col: a }); } else want.push({ col: w });
        }
        if (eat('as')) word();
      } while (eat(','));
      if (!eat('from')) {
        end();
        const f = want[0];
        if (f.fn === 'version') return { cols: ['version'], rows: [['PostgreSQL 16.6 (pretend edition)']] };
        if (f.fn === 'now') return { cols: ['now'], rows: [[new Date(this.now()).toISOString().replace('T', ' ').slice(0, 19)]] };
        if (f.col === '1') return { cols: ['?column?'], rows: [[1]] };
        throw new Error(`column "${f.col}" does not exist`);
      }
      const t = table(), ok = where(t);
      let rows = t.rows.filter(ok);
      if (eat('order')) {
        need('by'); const c = col(t, word()); const desc = eat('desc') || (eat('asc'), false);
        rows = [...rows].sort((a, b) => ((a[c]! < b[c]! ? -1 : a[c]! > b[c]! ? 1 : 0) * (desc ? -1 : 1)));
      }
      if (eat('limit')) rows = rows.slice(0, Number(value()));
      end();
      if (want.some(w => w.fn)) {
        const all = t.rows.filter(ok);
        return { cols: want.map(w => w.fn ?? w.col!), rows: [want.map(w => {
          if (!w.fn) throw new Error(`column "${w.col}" must appear in the GROUP BY clause or be used in an aggregate function`);
          if (w.fn === 'count') return all.length;
          const v = all.map(r => r[col(t, w.col!)]).filter(x => x !== null);
          if (w.fn === 'max' || w.fn === 'min') return v.length ? v.reduce((a, b) => ((w.fn === 'max' ? b! > a! : b! < a!) ? b : a)) : null;
          if (w.fn === 'sum') return Math.round(v.reduce<number>((a, b) => a + Number(b), 0) * 100) / 100;
          throw new Error(`function ${w.fn}() isn't in this game's database`);
        })] };
      }
      const idx = want.flatMap(w => (w.col === '*' ? t.cols.map((_, n) => n) : [col(t, w.col!)]));
      return { cols: idx.map(n => t.cols[n]), rows: rows.map(r => idx.map(n => r[n])) };
    }
    if (eat('insert')) {
      need('into'); const t = table();
      let cols = t.cols;
      if (eat('(')) { cols = []; do cols.push(word()); while (eat(',')); need(')'); }
      need('values'); need('('); const vals: Cell[] = []; do vals.push(value()); while (eat(',')); need(')'); end();
      if (vals.length !== cols.length) throw new Error('INSERT has a different number of expressions than target columns');
      mayWrite();
      const row: Cell[] = t.cols.map(() => null);
      cols.forEach((c, n) => { row[col(t, c)] = vals[n]; });
      if (t.cols[0] === 'id' && row[0] === null) row[0] = t.rows.reduce((a, r) => Math.max(a, Number(r[0])), 0) + 1;
      t.rows.push(row);
      return { tag: 'INSERT 0 1' };
    }
    if (eat('update')) {
      const t = table(); need('set'); const set: [number, Cell][] = [];
      do { const c = col(t, word()); need('='); set.push([c, value()]); } while (eat(','));
      const ok = where(t); end(); mayWrite();
      const hit = t.rows.filter(ok); for (const r of hit) for (const [c, v] of set) r[c] = v;
      return { tag: `UPDATE ${hit.length}` };
    }
    if (eat('delete')) {
      need('from'); const t = table(), ok = where(t); end(); mayWrite();
      const n = t.rows.length; t.rows = t.rows.filter(r => !ok(r));
      return { tag: `DELETE ${n - t.rows.length}` };
    }
    if (eat('alter') && (eat('role') || eat('user'))) {
      const who = word(); eat('with');
      if (!eat('password')) throw bad();
      const v = value(); end();
      if (!this.roles.get(role)?.superuser && role !== who) throw new Error('permission denied to alter role');
      const r = this.roles.get(who); if (!r) throw new Error(`role "${who}" does not exist`);
      const why = this.blocked(); if (why) throw new Error(why);
      r.password = String(v);
      return { tag: 'ALTER ROLE' };
    }
    const first = k[0].v;
    if (['create', 'drop', 'grant', 'revoke', 'vacuum', 'begin', 'commit', 'truncate', 'explain', 'alter', 'show', 'with'].includes(first))
      throw new Error(`"${first.toUpperCase()}" is real SQL, but this game's database doesn't have it`);
    i = 0; throw bad();
  }
  dump(): string {
    const out = ['--', '-- PostgreSQL database dump', '--', ''];
    for (const [n, t] of this.tables) {
      out.push(`CREATE TABLE public.${n} (`, t.cols.map((c, i) => `    ${c} ${t.types[i]}`).join(',\n'), ');', '',
        `COPY public.${n} (${t.cols.join(', ')}) FROM stdin;`, ...t.rows.map(r => r.map(v => (v === null ? '\\N' : typeof v === 'boolean' ? (v ? 't' : 'f') : String(v))).join('\t')), '\\.', '');
    }
    out.push('--', '-- PostgreSQL database dump complete', '--', '');
    return out.join('\n');
  }
}
export function formatResult(r: Result): string {
  if (r.error) return r.error + '\n';
  if (r.tag) return r.tag + '\n';
  if (!r.cols) return '';
  const cell = (v: Cell) => (v === null ? '' : typeof v === 'boolean' ? (v ? 't' : 'f') : String(v));
  const rows = r.rows!.map(x => x.map(cell));
  const w = r.cols.map((c, i) => Math.max(c.length, ...rows.map(x => x[i].length)));
  const num = r.cols.map((_, i) => r.rows!.length > 0 && r.rows!.every(x => x[i] === null || typeof x[i] === 'number'));
  const mid = (s: string, n: number) => { const l = Math.floor((n - s.length) / 2); return ' '.repeat(l) + s + ' '.repeat(n - s.length - l); };
  return [r.cols.map((c, i) => ' ' + mid(c, w[i]) + ' ').join('|').trimEnd(), w.map(n => '-'.repeat(n + 2)).join('+'),
    ...rows.map(x => x.map((v, i) => ' ' + (num[i] ? v.padStart(w[i]) : v.padEnd(w[i])) + ' ').join('|').trimEnd()),
    `(${rows.length} row${rows.length === 1 ? '' : 's'})`, ''].join('\n') + '\n';
}
