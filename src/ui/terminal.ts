// The terminal window: typing, history, Tab, colours, and the full-screen tools (nano, less, psql, tail -f).
import { ansi, clear, h } from './dom.ts';
import { Shell, type TtyAsk } from '../sim/shell.ts';
import type { Machine } from '../sim/machine.ts';
import type { Win } from './windows.ts';

export class Terminal {
  /** Told about every command line you run. The tutorial listens. */
  static onRun: ((line: string) => void) | null = null;
  sh: Shell; win: Win; private log = h('div', { class: 'term-log' }); private line = h('div', { class: 'term-line' }); private ps = h('span', { class: 'term-ps' });
  private input = h('textarea', { class: 'term-in', rows: 1, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Terminal command line' }) as HTMLTextAreaElement;
  private screen = h('div', { class: 'term' }); private at = 0; private draft = ''; private follow: number | null = null; private sql: Extract<TtyAsk, { kind: 'psql' }> | null = null; private sqlBuf = ''; private closed = false; private lastTab = 0;
  private m: Machine;
  constructor(win: Win, m: Machine) {
    this.win = win; this.m = m; this.sh = new Shell(m, 'tech');
    this.line.append(this.ps, this.input); this.screen.append(this.log, this.line); win.body.append(this.screen);
    this.screen.addEventListener('mouseup', () => { if (!getSelection()?.toString()) this.input.focus({ preventScroll: true }); });
    const grab = () => (win.body.querySelector<HTMLElement>('.overlay textarea, .overlay .pager') ?? this.input).focus({ preventScroll: true });
    win.onfocus = () => { grab(); setTimeout(() => { if (!win.body.contains(document.activeElement)) grab(); }); };
    win.onclose = () => this.stopFollow();
    this.input.addEventListener('keydown', e => this.key(e)); this.input.addEventListener('input', () => this.grow());
    this.input.addEventListener('paste', e => { const t = e.clipboardData?.getData('text') ?? ''; if (!t.includes('\n')) return; e.preventDefault(); const l = t.replace(/\r/g, '').split('\n'); const rest = l.pop()!; for (const x of l) { this.input.value += x; this.enter(); } this.input.value += rest; this.grow(); });
    addEventListener('resize', () => this.size()); this.connect();
  }
  private connect() {
    this.closed = false; this.sh = new Shell(this.m, 'tech'); this.size();
    this.print(`\x1b[2mConnecting to tech@${this.m.hostname} (${this.m.ip})...\x1b[0m\n`);
    try { this.print(this.m.disk.read('/etc/motd')); } catch { /* someone deleted it */ }
    this.print('\x1b[2mNew here? Type help, or read the notes with: cat README.txt\x1b[0m\n\n'); this.prompt();
  }
  private size() { const w = this.screen.clientWidth - 28; if (w > 100) this.sh.env.COLUMNS = String(Math.max(40, Math.floor(w / 8.05))); }
  private print(s: string) { if (!s) return; this.log.append(ansi(s)); while (this.log.childNodes.length > 4000) this.log.firstChild!.remove(); this.bottom(); }
  private bottom() { this.screen.scrollTop = this.screen.scrollHeight; }
  private grow() { this.input.style.height = 'auto'; this.input.style.height = this.input.scrollHeight + 'px'; this.bottom(); }
  private psText(): string {
    if (this.closed) return ''; if (this.sql) return this.sqlBuf ? this.sql.prompt.replace('=', '-') : this.sql.prompt;
    const p = this.sh.prompt(); return `\x1b[1;32m${p.who}\x1b[0m:\x1b[1;34m${p.where}\x1b[0m${p.end} `;
  }
  private prompt() { clear(this.ps); this.ps.append(ansi(this.psText())); const p = this.sh.prompt(); this.win.title(this.sql ? 'psql' : `${p.who}: ${p.where}`); this.input.value = ''; this.grow(); }
  private stopFollow() { if (this.follow !== null) { clearInterval(this.follow); this.follow = null; this.line.classList.remove('busy'); } }
  private enter() {
    const text = this.input.value; this.print(this.psText() + text + '\n');
    if (this.closed) { this.connect(); return; }
    if (this.sql) { this.sqlLine(text); this.prompt(); return; }
    if (text.trim()) { if (this.sh.history[this.sh.history.length - 1] !== text) this.sh.history.push(text); }
    this.at = this.sh.history.length; this.draft = '';
    let ask: TtyAsk | null = null;
    this.sh.exec(text, { out: s => this.print(s), err: s => this.print(s), ask: a => { ask = a; } });
    Terminal.onRun?.(text);
    const last = this.log.lastChild; if (last && !last.textContent!.endsWith('\n')) this.log.append('\n');
    this.prompt(); if (ask) this.ask(ask);
  }
  private sqlLine(s: string) {
    const t = s.trim();
    if (/^(\\q|exit|quit)\s*;?$/.test(t)) { this.sql = null; this.sqlBuf = ''; return; }
    if (t === 'help' && !this.sqlBuf) { this.print('You are using psql, the PostgreSQL client.\nType \\? for the list of commands, \\q to quit. End SQL with a semicolon.\n'); return; }
    if (t.startsWith('\\') && !this.sqlBuf) { this.print(this.sql!.run(t)); return; }
    if (!t) return; this.sqlBuf += (this.sqlBuf ? ' ' : '') + t;
    if (t.endsWith(';')) { const q = this.sqlBuf; this.sqlBuf = ''; const r = this.sql!.run(q); this.print(r); if (r.startsWith('FATAL')) this.sql = null; }
  }
  private ask(a: TtyAsk) {
    if (a.kind === 'clear') { clear(this.log); return; }
    if (a.kind === 'exit') { this.print(`logout\nConnection to ${this.m.hostname} closed. Press Enter to connect again.\n`); this.closed = true; this.prompt(); return; }
    if (a.kind === 'psql') { this.sql = a; this.sqlBuf = ''; this.prompt(); return; }
    if (a.kind === 'follow') { this.line.classList.add('busy'); clear(this.ps); this.follow = window.setInterval(() => this.print(a.poll()), 400); return; }
    if (a.kind === 'pager') this.pager(a.text, a.title); else this.editor(a);
  }
  private key(e: KeyboardEvent) {
    const i = this.input, ctrl = e.ctrlKey && !e.altKey && !e.metaKey, k = e.key.toLowerCase();
    if (this.follow !== null) { if (ctrl && k === 'c' && !getSelection()?.toString()) { this.stopFollow(); this.print('^C\n'); this.prompt(); e.preventDefault(); } else if (!ctrl) e.preventDefault(); return; }
    if (e.key === 'Enter') { e.preventDefault(); this.enter(); return; }
    if (ctrl && k === 'c' && !getSelection()?.toString() && i.selectionStart === i.selectionEnd) { e.preventDefault(); this.print(this.psText() + i.value + '^C\n'); this.sqlBuf = ''; this.at = this.sh.history.length; this.prompt(); return; }
    if (ctrl && k === 'l') { e.preventDefault(); clear(this.log); return; }
    if (ctrl && k === 'd' && !i.value) { e.preventDefault(); if (this.closed) return; i.value = this.sql ? '\\q' : 'exit'; this.enter(); return; }
    if (ctrl && k === 'u') { e.preventDefault(); i.value = i.value.slice(i.selectionStart); i.setSelectionRange(0, 0); this.grow(); return; }
    if (ctrl && k === 'k') { e.preventDefault(); i.value = i.value.slice(0, i.selectionStart); this.grow(); return; }
    if (ctrl && (k === 'a' || k === 'e')) { e.preventDefault(); const p = k === 'a' ? 0 : i.value.length; i.setSelectionRange(p, p); return; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault(); const H = this.sh.history; if (this.at >= H.length) this.draft = i.value;
      this.at = Math.max(0, Math.min(H.length, this.at + (e.key === 'ArrowUp' ? -1 : 1))); i.value = this.at === H.length ? this.draft : H[this.at]; i.setSelectionRange(i.value.length, i.value.length); this.grow(); return;
    }
    if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); this.screen.scrollTop += (e.key === 'PageUp' ? -0.8 : 0.8) * this.screen.clientHeight; return; }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault(); if (this.sql || this.closed) return; const pos = i.selectionStart, head = i.value.slice(0, pos), c = this.sh.complete(head); if (!c.options.length) return;
      let common = c.options[0]; for (const o of c.options) while (!o.startsWith(common)) common = common.slice(0, -1);
      if (common.length > head.length - c.from) { i.value = head.slice(0, c.from) + common + i.value.slice(pos); const p = c.from + common.length; i.setSelectionRange(p, p); this.grow(); }
      else if (c.options.length > 1 && Date.now() - this.lastTab < 900) this.print(this.psText() + i.value + '\n' + c.options.map(o => o.trim().replace(/(.)\/$/, '$1\0').split('/').pop()!.replace('\0', '/')).join('  ') + '\n');
      this.lastTab = Date.now();
    }
  }
  private overlay(...kids: HTMLElement[]): { done: () => void } { const o = h('div', { class: 'overlay' }, ...kids); this.win.body.append(o); this.screen.inert = true; return { done: () => { o.remove(); this.screen.inert = false; this.input.focus({ preventScroll: true }); } }; }
  private pager(text: string, title: string) {
    const body = h('div', { class: 'pager', tabIndex: 0 }), foot = h('div', { class: 'bar' }), l = text.split('\n'); let find = ''; let typing: string | null = null;
    const draw = () => { clear(body); for (const x of l) { const i = find ? x.toLowerCase().indexOf(find.toLowerCase()) : -1; body.append(i < 0 ? h('div', {}, x || ' ') : h('div', { class: 'hit' }, x.slice(0, i), h('mark', {}, x.slice(i, i + find.length)), x.slice(i + find.length))); } };
    const say = (s?: string) => { foot.textContent = typing !== null ? '/' + typing : s ?? `${title}   arrows, space: move   /: search   n: next   g G: start, end   q: leave`; };
    const next = () => { const hits = [...body.querySelectorAll<HTMLElement>('.hit')], to = hits.find(x => x.offsetTop > body.scrollTop + 4) ?? hits[0]; if (to) { body.scrollTop = to.offsetTop; say(); } else say('Pattern not found  (press a key)'); };
    draw(); say(); const o = this.overlay(body, foot); body.focus(); if (title.includes('(end)')) body.scrollTop = body.scrollHeight;
    body.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; e.preventDefault(); e.stopPropagation(); const page = body.clientHeight * 0.9;
      if (typing !== null) { if (e.key === 'Enter') { find = typing; typing = null; draw(); if (find) next(); else say(); } else if (e.key === 'Escape') { typing = null; say(); } else { typing = e.key === 'Backspace' ? typing.slice(0, -1) : e.key.length === 1 ? typing + e.key : typing; say(); } return; }
      const go: Record<string, number> = { ArrowDown: 20, j: 20, Enter: 20, ArrowUp: -20, k: -20, ' ': page, f: page, PageDown: page, b: -page, PageUp: -page, g: -1e9, Home: -1e9, G: 1e9, End: 1e9 };
      if (e.key === 'q' || e.key === 'Escape') o.done(); else if (e.key === '/') { typing = ''; say(); } else if (e.key === 'n') next(); else if (go[e.key]) { body.scrollTop += go[e.key]; say(); }
    });
  }
  private editor(a: Extract<TtyAsk, { kind: 'edit' }>) {
    const ta = h('textarea', { class: 'edit', spellcheck: false, value: a.text, wrap: 'off', 'aria-label': 'File contents' }) as HTMLTextAreaElement, msg = h('div', { class: 'edit-msg' }, a.locked ? `[ File '${a.path}' is unwritable ]  You can read it, but not save. Leave, then use sudo nano.` : a.isNew ? '[ New File ]' : `[ Read ${a.text.split('\n').length - (a.text.endsWith('\n') ? 1 : 0)} lines ]`), head = h('div', { class: 'bar' }), pos = h('span'); let saved = a.text, leaving = false;
    const btn = (k: string, t: string, f: () => void) => h('button', { class: 'nano-key', onclick: () => { f(); ta.focus(); } }, h('b', {}, k), ' ' + t);
    const title = () => { clear(head); head.append(h('span', {}, 'GNU nano (game)'), h('span', {}, a.path), h('span', {}, ta.value !== saved ? 'Modified' : '')); const up = ta.value.slice(0, ta.selectionStart).split('\n'); pos.textContent = `line ${up.length}, col ${up[up.length - 1].length + 1}`; };
    const save = (): boolean => { const t = ta.value && !ta.value.endsWith('\n') ? ta.value + '\n' : ta.value, why = a.save(a.path, t); if (why) { msg.textContent = `[ Error writing ${a.path}: ${why} ]`; return false; } saved = ta.value; msg.textContent = `[ Wrote ${t.split('\n').length - 1} lines ]`; title(); return true; };
    const foot = h('div', { class: 'edit-foot' }, btn('Ctrl+O', 'Save', save), btn('Ctrl+X', 'Leave', () => leave()), btn('Ctrl+W', 'Find', () => find()), pos);
    const o = this.overlay(head, ta, msg, foot);
    const leave = () => { if (ta.value === saved) { o.done(); return; } leaving = true; ta.readOnly = true; clear(msg); msg.append('Save modified buffer?  ', h('button', { onclick: () => answer('y') }, 'Y  Yes'), h('button', { onclick: () => answer('n') }, 'N  No'), h('button', { onclick: () => answer('c') }, 'Ctrl+C  Cancel')); };
    const answer = (k: string) => { if (k === 'y') { leaving = false; ta.readOnly = false; if (save()) o.done(); } else if (k === 'n') o.done(); else if (k === 'c' || k === 'escape') { leaving = false; ta.readOnly = false; msg.textContent = '[ Cancelled ]'; ta.focus(); } };
    const find = () => { const box = h('input', { class: 'find', 'aria-label': 'Find' }) as HTMLInputElement; clear(msg); msg.append('Find: ', box); box.focus(); box.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { msg.textContent = ''; ta.focus(); } if (e.key !== 'Enter') return; const q = box.value.toLowerCase(), t = ta.value.toLowerCase(); let i = t.indexOf(q, ta.selectionEnd); if (i < 0) i = t.indexOf(q); ta.focus(); if (!q || i < 0) { msg.textContent = `[ "${box.value}" not found ]`; return; } ta.setSelectionRange(i, i + q.length); ta.scrollTop = (ta.value.slice(0, i).split('\n').length - 4) * 20; msg.textContent = ''; title(); }); };
    ta.addEventListener('keydown', e => {
      const k = e.key.toLowerCase(); if (leaving) { e.preventDefault(); if (e.ctrlKey && k === 'c') answer('c'); else if (!e.ctrlKey) answer(k); return; }
      if (e.ctrlKey && (k === 'o' || k === 's')) { e.preventDefault(); save(); } else if (e.ctrlKey && k === 'x' && ta.selectionStart === ta.selectionEnd) { e.preventDefault(); leave(); } else if (e.ctrlKey && (k === 'w' || k === 'f')) { e.preventDefault(); find(); } else if (e.key === 'Tab') { e.preventDefault(); ta.setRangeText('    ', ta.selectionStart, ta.selectionEnd, 'end'); title(); }
    });
    for (const ev of ['input', 'keyup', 'click']) ta.addEventListener(ev, title); title(); ta.focus(); ta.setSelectionRange(0, 0); ta.scrollTop = 0;
  }
}
