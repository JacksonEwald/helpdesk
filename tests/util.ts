import { Shell, type TtyAsk } from '../src/sim/shell.ts';
import type { Machine } from '../src/sim/machine.ts';
export function term(m: Machine, user = 'tech') {
  const sh = new Shell(m, user); let ask: TtyAsk | null = null;
  const run = (line: string, tty = false) => { let out = '', err = ''; ask = null; const code = sh.exec(line, { out: s => (out += s), err: s => (err += s), ask: tty ? a => { ask = a; } : undefined }); return { out, err, code, all: out + err, ask: ask as TtyAsk | null }; };
  return { sh, run };
}
