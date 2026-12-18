// Helpdesk: the desktop, the ticket you're working on, and everything you can open.
import './style.css';
import { tickets } from './tickets/index.ts';
import type { Ticket } from './tickets/types.ts';
import type { Machine } from './sim/machine.ts';
import { PAR, RANKS, rank, score, type Score } from './score.ts';
import { clear, h } from './ui/dom.ts';
import { Desk, type Win } from './ui/windows.ts';
import { Terminal } from './ui/terminal.ts';
import { pages } from './ui/handbook.ts';

declare const __VERSION__: string;
const VERSION = __VERSION__;
interface Save { best: Record<string, number>; relaxed: boolean; seen: boolean; big: boolean; news?: string }
interface Msg { who: string; text: string; me?: boolean }
interface Job { t: Ticket; m: Machine; seconds: number; hints: number; tries: number; chat: Msg[]; asked: Set<number>; lines: string[]; page: string; fixed: boolean; notes: string; waiting: boolean; result?: { score: Score; cause: boolean; gaveUp: boolean } }

const KEY = 'helpdesk.save.1';
const save: Save = { best: {}, relaxed: false, seen: false, big: false };
try { Object.assign(save, JSON.parse(localStorage.getItem(KEY) ?? '{}')); } catch { /* private mode: play without saving */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* same */ } };
const points = () => Object.values(save.best).reduce((a, b) => a + b, 0);
const real = tickets.filter(t => !t.tutorial), practice = tickets.find(t => t.tutorial)!;
const firstUnsolved = () => real.find(t => !save.best[t.id])?.id ?? real[0].id;
let job: Job | null = null, picked = firstUnsolved();

// ---------------------------------------------------------------- the desktop
const area = h('main', { class: 'desk' }), dock = h('nav', { class: 'dock', 'aria-label': 'Apps' }), bar = h('header', { class: 'top' }), toasts = h('div', { class: 'toasts', role: 'status' });
document.querySelector('#app')!.append(bar, area, dock, toasts);
const desk = new Desk(area), draws = new Map<string, () => void>(), unread = new Set<string>();
document.body.classList.toggle('big', save.big);
const single = (app: string, title: string, o: { w: number; h: number; x: number; y: number }, fill: (w: Win) => () => void) => () => {
  const old = desk.wins.find(w => w.app === app); if (old) { old.focus(); return old; }
  const w = desk.open(app, title, o); w.onclose = () => draws.delete(app); const f = fill(w); draws.set(app, f); f(); return w;
};
const redraw = (...apps: string[]) => { for (const a of apps.length ? apps : [...draws.keys()]) draws.get(a)?.(); };
function toast(text: string, act?: () => void) { const t = h('button', { class: 'toast', onclick: () => { t.remove(); act?.(); } }, text); toasts.append(t); setTimeout(() => t.remove(), 7000); }
const W = () => area.clientWidth, H = () => area.clientHeight;

const ICON: Record<string, string> = {
  tickets: 'M4 7h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM14 7v12', terminal: 'M3 5h18v14H3zM7 9l3 3-3 3M12 15h4', browser: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  messages: 'M4 5h16v11H10l-5 4v-4H4z', report: 'M6 3h9l4 4v14H6zM9 11h7M9 15h7', handbook: 'M5 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H5zM21 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z',
};
function icon(name: string) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', ICON[name]); s.append(p); return s; }
const apps: [string, string, () => void][] = [['tickets', 'Tickets', () => openTickets()], ['terminal', 'Terminal', () => openTerminal()], ['browser', 'Browser', () => openBrowser()], ['messages', 'Messages', () => openMessages()], ['report', 'Notes', () => openReport()], ['handbook', 'Handbook', () => openHandbook()]];
function drawDock() {
  clear(dock);
  for (const [id, name, open] of apps) {
    const mine = desk.wins.filter(w => w.app === id), off = !job && ['terminal', 'browser', 'messages', 'report'].includes(id);
    dock.append(h('button', { class: 'app' + (mine.length ? ' open' : '') + (desk.front?.app === id ? ' on' : ''), disabled: off, title: off ? 'Take a ticket first' : name, onclick: () => {
      if (!mine.length) { open(); return; }
      const f = desk.front; if (f?.app === id) { if (mine.length > 1) mine.sort((a, b) => Number(a.el.style.zIndex) - Number(b.el.style.zIndex))[0].focus(); else f.min(); } else mine.sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0].focus();
    } }, icon(id), h('span', {}, name), unread.has(id) && h('i', { class: 'dot', 'aria-label': 'new' })));
    if (id === 'terminal') dock.append(h('button', { class: 'plus', disabled: off, title: 'Open another terminal', 'aria-label': 'Open another terminal', onclick: () => openTerminal() }, '+'));
  }
}
desk.changed = () => { const f = desk.front?.app; if (f) unread.delete(f); drawDock(); };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const timer = h('span', { class: 'timer' });
function drawBar() {
  clear(bar);
  const p = points(), next = RANKS.find(r => r[0] > p);
  bar.append(h('strong', { class: 'logo' }, h('b', {}, '>'), 'Helpdesk'), h('span', { class: 'now' }, job ? `${job.t.id}  ${job.t.subject}` : 'No ticket open'), timer,
    h('span', { class: 'rank', title: next ? `${next[0] - p} points to ${next[1]}` : 'Top rank' }, h('b', {}, rank(p)), ` ${p.toLocaleString('en')} pts`));
  tickTimer();
}
function tickTimer() { if (!job || job.result || save.relaxed) { timer.textContent = ''; return; } timer.textContent = clock(job.seconds); timer.classList.toggle('late', job.seconds > PAR[job.t.level] * 60); timer.title = `Target: ${PAR[job.t.level]} minutes. Going over costs a little, never everything.`; }

// ---------------------------------------------------------------- working a ticket
function take(t: Ticket) {
  for (const w of [...desk.wins]) if (['terminal', 'browser', 'messages', 'report'].includes(w.app)) w.close();
  if (tut && !t.tutorial) { tut = null; coachBox.remove(); }
  const m = t.build(); t.break(m);
  job = { t, m, seconds: 0, hints: 0, tries: 0, chat: [{ who: t.from.name, text: t.body }], asked: new Set(), lines: [], page: '', fixed: false, notes: '', waiting: false };
  picked = t.id; drawBar(); redraw(); openBrowser(); openTerminal(); drawDock();
}
function drop(why: 'restart' | 'giveup') {
  if (!job) return;
  if (why === 'restart') { const { notes, hints, tries, seconds } = job, t = job.t; take(t); Object.assign(job!, { notes, hints, tries, seconds }); redraw(); toast('Fresh server. The clock, hints and your notes carry on.'); return; }
  job.result = { score: { total: 0, lines: [['Gave up this time', '0']] }, cause: false, gaveUp: true }; redraw(); drawBar(); openReport();
}
function say(msg: Msg) { if (!job) return; job.chat.push(msg); if (!msg.me && desk.front?.app !== 'messages') { unread.add('messages'); drawDock(); } redraw('messages'); }
function tellClient() {
  const j = job; if (!j || j.waiting || j.fixed || j.result) return;
  openMessages(); say({ who: 'You', me: true, text: "I think it's fixed. Could you try it, please?" }); j.waiting = true; j.tries++; redraw('messages', 'tickets');
  setTimeout(() => {
    if (job !== j) return; const r = j.t.check(j.m); j.waiting = false; say({ who: j.t.from.name, text: r.says });
    if (r.ok) { j.fixed = true; redraw(); toast('Fixed! Write the client a short report.', () => openReport()); setTimeout(() => job === j && openReport(), 1600); } else { redraw('tickets', 'messages'); toast(`${j.t.from.name}: not fixed yet`, () => openMessages()); }
  }, 1500);
}
function finish(cause: number, report: string) {
  const j = job!; const ok = cause === j.t.right;
  if (j.t.tutorial) { j.result = { score: { total: 0, lines: [['Practice ticket', 'no points']] }, cause: ok, gaveUp: false }; redraw(); coachCheck(); return; }
  const s = score({ level: j.t.level, seconds: j.seconds, hints: j.hints, cause: ok, report, relaxed: save.relaxed, tries: j.tries });
  const was = rank(points()); j.result = { score: s, cause: ok, gaveUp: false }; save.best[j.t.id] = Math.max(save.best[j.t.id] ?? 0, s.total); store();
  drawBar(); redraw(); if (rank(points()) !== was) toast(`New rank: ${rank(points())}`);
}
function closeJob() { if (tut) { tut = null; coachBox.remove(); } job = null; for (const w of [...desk.wins]) if (['terminal', 'browser', 'messages', 'report'].includes(w.app)) w.close(); picked = firstUnsolved(); unread.clear(); drawBar(); redraw(); openTickets(); drawDock(); }

const openTickets = single('tickets', 'Tickets', { w: 820, h: 560, x: 40, y: 30 }, w => () => {
  clear(w.body); const list = h('div', { class: 'side', role: 'list' });
  for (const t of real) list.append(h('button', { class: 'row' + (t.id === picked ? ' on' : ''), onclick: () => { picked = t.id; redraw('tickets'); } }, h('span', { class: 'row-top' }, h('b', {}, t.from.name), h('span', { class: 'lvl ' + t.level }, t.level)), h('span', { class: 'row-sub' }, t.subject), h('span', { class: 'row-id' }, t.id, job?.t === t && !job.result ? '  open now' : save.best[t.id] ? `  solved, ${save.best[t.id]} pts` : '')));
  list.append(h('p', { class: 'note' }, 'More tickets are on the way. This is an early version.'));
  const t = tickets.find(x => x.id === picked)!, mine = job?.t === t && !job.result, pane = h('article', { class: 'pane' }, h('h2', {}, t.subject), h('p', { class: 'meta' }, `${t.from.name}, ${t.from.role.toLowerCase()} at ${t.company}`), ...t.body.split('\n\n').map(p => h('p', {}, p.replace(/\n/g, ' '))));
  const acts = h('div', { class: 'acts' }); pane.append(acts);
  if (mine) {
    const j = job!; acts.append(h('button', { class: 'go', disabled: j.waiting || j.fixed, onclick: tellClient }, j.waiting ? 'They\'re trying it...' : "Tell them it's fixed"), h('button', { disabled: j.hints >= 3 || j.fixed, onclick: () => { j.hints++; redraw('tickets'); } }, j.hints >= 3 ? 'No hints left' : `Hint ${j.hints + 1} of 3 (costs 15%)`), h('button', { onclick: () => confirmBox('Start this ticket over?', 'You get a fresh copy of the broken server. The clock keeps going.', 'Start over', () => drop('restart')) }, 'Start this ticket over'), h('button', { class: 'quiet', onclick: () => confirmBox('Give up on this ticket?', "You'll see the answer and score nothing this time. You can play it again later.", 'Give up', () => drop('giveup')) }, 'Give up'));
    for (let i = 0; i < j.hints; i++) pane.append(h('div', { class: 'hint' }, h('b', {}, `Hint ${i + 1}`), h('p', {}, t.hints[i])));
  } else acts.append(h('button', { class: 'go', onclick: () => { if (job && !job.result) confirmBox('Switch tickets?', `You're still working on "${job.t.subject}". That server will be thrown away.`, 'Switch', () => take(t)); else take(t); } }, save.best[t.id] ? 'Play it again' : 'Take this ticket'), h('span', { class: 'note' }, save.relaxed ? 'Relaxed mode: no clock' : `Target: ${PAR[t.level]} minutes`));
  w.body.append(h('div', { class: 'split' }, list, pane));
});
function confirmBox(title: string, text: string, yes: string, f: () => void) {
  const d = h('dialog', { class: 'ask' }, h('h2', {}, title), h('p', {}, text), h('div', { class: 'acts' }, h('button', { class: 'go', onclick: () => { d.close(); f(); } }, yes), h('button', { onclick: () => d.close() }, 'Cancel'))) as HTMLDialogElement;
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
}
function openTerminal() { if (!job) return; const w = desk.open('terminal', 'Terminal', { w: Math.min(860, W() * 0.6), h: Math.min(560, H() * 0.75), x: W() * 0.36, y: H() * 0.16 }); new Terminal(w, job.m); w.focus(); return w; }

// ---------------------------------------------------------------- the client's website, as a visitor sees it
const openBrowser = single('browser', 'Browser', { w: 620, h: 520, x: 50, y: 60 }, w => {
  let path = '/', method = 'GET', form: Record<string, string> | undefined, hist: string[] = []; const url = h('input', { class: 'url', spellcheck: false, 'aria-label': 'Address' }) as HTMLInputElement, view = h('div', { class: 'web' });
  const go = (p: string, me = 'GET', f?: Record<string, string>) => { if (p !== path) hist.push(path); path = p; method = me; form = f; load(); };
  w.body.append(h('form', { class: 'nav', onsubmit: (e: Event) => { e.preventDefault(); const x = /^(?:https?:\/\/)?([^/]*)(\/.*)?$/.exec(url.value.trim()); if (x && x[1] && x[1].replace(/^www\./, '').replace(/:80$/, '') !== job!.t.url) { view.replaceChildren(h('div', { class: 'fail' }, h('h1', {}, "This page isn't in the game"), h('p', {}, `The browser only reaches ${job!.t.url}.`))); return; } go(x?.[2] ?? '/'); } },
    h('button', { type: 'button', 'aria-label': 'Back', title: 'Back', onclick: () => { const p = hist.pop(); if (p) { path = p; method = 'GET'; load(); } } }, '‹'), h('button', { type: 'button', 'aria-label': 'Reload', title: 'Reload', onclick: () => { if (method === 'POST') { path = '/'; method = 'GET'; } load(); } }, '⟳'), url), view);
  const load = () => {
    if (!job) return; url.value = `http://${job.t.url}${path}`; const r = job.m.request({ host: job.t.url, path, method, form, agent: 'Mozilla/5.0' }); view.className = 'web'; view.scrollTop = 0;
    job.page = r?.page?.kind ?? (r ? 'other' : 'none'); setTimeout(coachCheck);
    if (!r) { view.classList.add('plain'); view.replaceChildren(h('div', { class: 'fail' }, h('h1', {}, "Can't connect"), h('p', {}, `${job.t.url} refused to connect. Nothing answered at that address.`), h('button', { onclick: load }, 'Try again'))); return; }
    const p = r.page ?? {}, link = (to: string, ...k: (Node | string)[]) => h('a', { href: '#', onclick: (e: Event) => { e.preventDefault(); go(to); } }, ...k), money = (n: unknown) => '$' + Number(n).toFixed(2);
    const frame = (...k: (Node | string)[]) => h('div', { class: 'shop' }, h('div', { class: 'shop-head' }, link('/', String(p.name ?? 'Shop')), h('span', {}, 'New and second-hand, since 1987')), ...k, p.hours ? h('footer', { class: 'shop-foot' }, String(p.hours)) : null);
    if (p.kind === 'home') view.replaceChildren(frame(h('div', { class: 'books' }, ...p.books.map((b: any) => h('div', { class: 'book' }, h('div', { class: 'cover', style: `--h:${(Number(b.id) * 47) % 360}` }, String(b.title)), link('/book/' + b.id, String(b.title)), h('small', {}, String(b.author)), h('b', {}, money(b.price)))))));
    else if (p.kind === 'book') { const b = p.books[0]; view.replaceChildren(frame(h('div', { class: 'one' }, h('div', { class: 'cover', style: `--h:${(Number(b.id) * 47) % 360}` }, String(b.title)), h('div', {}, h('h1', {}, String(b.title)), h('p', {}, String(b.author)), h('p', {}, h('b', {}, money(b.price)), `  ${b.stock} in the shop`), h('button', { class: 'buy', onclick: () => go('/checkout', 'POST', { book: String(b.id) }) }, 'Buy this book'))))); }
    else if (p.kind === 'thanks') view.replaceChildren(frame(h('div', { class: 'fail' }, h('h1', {}, 'Thank you!'), h('p', {}, `Order ${p.order} is on its way.`), link('/', 'Back to the shop'))));
    else if (p.kind === 'maintenance') view.replaceChildren(frame(h('div', { class: 'fail' }, h('h1', {}, "We're closed for maintenance"), h('p', {}, 'Back soon!'))));
    else if (p.kind === 'missing') view.replaceChildren(frame(h('div', { class: 'fail' }, h('h1', {}, 'Page not found'), link('/', 'Back to the shop'))));
    else { view.classList.add('plain'); const t = r.body.replace(/<title>.*?<\/title>/s, '').replace(/<[^>]+>/g, '').trim(); view.replaceChildren(h('div', { class: 'fail' + (p.kind === 'nginx' ? ' srv' : '') }, p.kind === 'nginx' ? h('h1', {}, `${p.status} ${p.title}`) : h('h1', {}, t || '(empty page)'), p.kind === 'nginx' && h('p', {}, 'nginx/1.24.0 (Ubuntu)'))); }
  };
  load(); return () => {};
});

// ---------------------------------------------------------------- talking to the client
const openMessages = single('messages', 'Messages', { w: 480, h: 560, x: 2000, y: 40 }, w => () => {
  if (!job) return; const j = job; clear(w.body); w.title(`Messages: ${j.t.from.name}`);
  const log = h('div', { class: 'chat' }, ...j.chat.map(c => h('div', { class: 'msg' + (c.me ? ' me' : '') }, h('small', {}, c.who), ...c.text.split('\n\n').map(p => h('p', {}, p.replace(/\n/g, ' ')))))); if (j.waiting) log.append(h('div', { class: 'msg' }, h('small', {}, j.t.from.name), h('p', { class: 'typing' }, 'trying it now...')));
  const asks = h('div', { class: 'asks' }); j.t.ask.forEach((a, i) => { if (!j.asked.has(i)) asks.append(h('button', { disabled: j.waiting, onclick: () => { j.asked.add(i); say({ who: 'You', me: true, text: a.q }); setTimeout(() => job === j && say({ who: a.who ?? j.t.from.name, text: a.a }), 700); } }, a.q)); });
  if (!j.fixed && !j.result) asks.append(h('button', { class: 'go', disabled: j.waiting, onclick: tellClient }, "It's fixed. Can you try it?"));
  w.body.append(log, asks); log.scrollTop = log.scrollHeight;
});

// ---------------------------------------------------------------- notes, the report, and what really happened
const openReport = single('report', 'Notes', { w: 620, h: 660, x: 160, y: 24 }, w => () => {
  if (!job) return; const j = job, t = j.t; clear(w.body); const pane = h('article', { class: 'pane' }); w.body.append(pane);
  if (j.result) {
    const r = j.result, a = t.answer; w.title('What really happened'); pane.append(h('h2', {}, r.gaveUp ? 'What was wrong' : 'Ticket closed'));
    if (!r.gaveUp) pane.append(h('p', { class: r.cause ? 'yes' : 'no' }, r.cause ? 'You found the real cause.' : `It works again, but that wasn't the real cause. It was this: ${t.causes[t.right].toLowerCase()}.`), h('table', { class: 'score' }, ...r.score.lines.map(l => h('tr', {}, h('td', {}, l[0]), h('td', {}, l[1]))), h('tr', { class: 'sum' }, h('td', {}, 'Points'), h('td', {}, String(r.score.total)))));
    for (const [k, v] of [['What happened', a.what], ['A good fix', a.fix], ['Worth remembering', a.learn], ['A report that works', a.report]]) pane.append(h('h3', {}, k), h('p', { class: k === 'A report that works' ? 'sample' : '' }, v));
    pane.append(h('div', { class: 'acts' }, h('button', { class: 'go', onclick: closeJob }, 'Back to the tickets'), h('span', { class: 'note' }, 'The server is still here if you want to look around first.'))); return;
  }
  const text = h('textarea', { class: 'notes', value: j.notes, 'aria-label': j.fixed ? 'Your message to the client' : 'Your notes', placeholder: j.fixed ? 'Is it working again? What happened, in their words? Was anything lost? Will it happen again?' : 'What you saw, what you tried, what you think it is. Only you can read this.', oninput: (e: Event) => { j.notes = (e.target as HTMLTextAreaElement).value; count(); } }) as HTMLTextAreaElement, n = h('span', { class: 'note' }), count = () => { const l = j.notes.trim().length; n.textContent = j.fixed ? (l >= 120 ? 'That\'s a proper report: +10%' : `A report of 120 characters or more earns 10% (${l} so far)`) : ''; };
  if (!j.fixed) { w.title('Notes'); pane.append(h('h2', {}, 'Notes'), h('p', {}, 'Keep track of what you find. When the ticket is fixed, this becomes your report to the client.'), text); count(); return; }
  w.title('Report'); let pick = -1; const send = h('button', { class: 'go', disabled: true, onclick: () => finish(pick, j.notes) }, 'Close the ticket') as HTMLButtonElement;
  pane.append(h('h2', {}, 'Close the ticket'), h('h3', {}, 'What was the real cause?'), h('div', { class: 'causes' }, ...t.causes.map((c, i) => h('label', {}, h('input', { type: 'radio', name: 'cause', onchange: () => { pick = i; send.disabled = false; } }), c))), h('h3', {}, `Your message to ${t.from.name}`), text, n, h('div', { class: 'acts' }, send)); count();
});
let page = 0;
const openHandbook = single('handbook', 'Handbook', { w: 780, h: 560, x: 120, y: 50 }, w => () => {
  clear(w.body); const p = pages[page];
  w.body.append(h('div', { class: 'split' }, h('div', { class: 'side thin' }, ...pages.map((x, i) => h('button', { class: 'row' + (i === page ? ' on' : ''), onclick: () => { page = i; redraw('handbook'); } }, x.title))),
    h('article', { class: 'pane' }, h('h2', {}, p.title), ...p.blocks.map(b => (typeof b === 'string' ? h('p', {}, b) : 'list' in b ? h('ul', {}, ...b.list.map(x => h('li', {}, x))) : h('div', { class: 'cmd' }, h('code', {}, b.code), b.note && h('span', {}, b.note)))))));
});

// ---------------------------------------------------------------- Help > Answers
const shown = new Set<string>(); let answerPick = '';
const openAnswers = single('answers', 'Answers', { w: 760, h: 560, x: 140, y: 40 }, w => () => {
  clear(w.body); const pane = h('article', { class: 'pane' });
  const list = h('div', { class: 'side' }, ...real.map(t => h('button', { class: 'row' + (t.id === answerPick ? ' on' : ''), onclick: () => reveal(t) }, h('span', { class: 'row-top' }, h('b', {}, t.id), h('span', { class: 'lvl ' + t.level }, t.level)), h('span', { class: 'row-sub' }, t.subject), h('span', { class: 'row-id' }, job?.t === t && !job.result ? 'open now' : save.best[t.id] ? 'solved' : ''))));
  const t = tickets.find(x => x.id === answerPick && shown.has(x.id));
  if (!t) pane.append(h('h2', {}, 'Answers'), h('p', {}, 'Stuck, or finished and curious? Pick a ticket to see what was wrong and how to fix it.'), h('p', { class: 'note' }, "Seeing the answer to the ticket you're working on ends it with no points. You can play it again later."));
  else { const a = t.answer; pane.append(h('h2', {}, t.subject), h('p', { class: 'meta' }, `${t.id}. The real cause: ${t.causes[t.right].toLowerCase()}.`)); for (const [k, v] of [['What happened', a.what], ['A good fix', a.fix], ['Worth remembering', a.learn], ['A report that works', a.report]]) pane.append(h('h3', {}, k), h('p', { class: k === 'A report that works' ? 'sample' : '' }, v)); }
  w.body.append(h('div', { class: 'split' }, list, pane));
});
function reveal(t: Ticket) {
  const show = () => { shown.add(t.id); answerPick = t.id; redraw('answers'); };
  if (shown.has(t.id)) { show(); return; }
  const mine = job?.t === t && !job.result;
  confirmBox(`See the answer to ${t.id}?`, mine ? "You're working on this ticket. Seeing the answer ends it with no points. You can play it again later." : "This shows exactly what's wrong and how to fix it.", 'Show the answer', () => { if (mine) drop('giveup'); show(); openAnswers()?.focus(); });
}

// ---------------------------------------------------------------- the tutorial: Mara shows you around
interface Step { say: string; show?: string; next?: string; done?: (j: Job) => boolean }
const ran = (j: Job, re: RegExp) => j.lines.some(l => re.test(l.trim()));
const steps: Step[] = [
  { say: "Hi, I'm Mara. I've looked after this server for years, and today I'll show you how I work. First, read Odette's ticket in the Tickets window.", next: "I've read it" },
  { say: 'Always see the problem for yourself. The Browser shows the website the way customers see it. 502 Bad Gateway means the web server is answering, but the program behind it isn\'t.', next: 'Got it' },
  { say: 'Now the Terminal. Click in it, type `ls` and press Enter. ls lists what\'s in the folder you\'re in.', show: 'ls', done: j => ran(j, /^ls\b/) },
  { say: 'There\'s a README.txt. Read it with cat. Type `cat R` and press Tab: the terminal finishes the name for you. Then press Enter.', show: 'cat README.txt', done: j => ran(j, /^cat\s+.*README/) },
  { say: 'The README says the website passes visitors on to a program called shop. Is it running? Ask the system: `systemctl status shop`', show: 'systemctl status shop', done: j => ran(j, /^systemctl\s+status\s+shop/) },
  { say: '"inactive (dead)" means it isn\'t running. The lines underneath are its log. To read the whole log of a service: `journalctl -u shop`', show: 'journalctl -u shop', done: j => ran(j, /journalctl\b.*-u\s*shop/) },
  { say: 'Someone stopped it this morning and never started it again. Start it. Services belong to the system, so you need sudo in front: `sudo systemctl start shop`', show: 'sudo systemctl start shop', done: j => j.m.isUp('shop') },
  { say: "Never trust a fix you haven't checked yourself. Reload the website in the Browser with the ⟳ button.", done: j => j.page === 'home' },
  { say: 'It works. Now tell Odette. In Messages, press "It\'s fixed. Can you try it?" She\'ll try it herself.', done: j => j.fixed },
  { say: 'Last, close the ticket. Pick the real cause, and write Odette a few lines in plain words: is it working, what happened, and was anything lost?', done: j => !!j.result },
  { say: "That's the job: see it, look, find the cause, fix it, check it, and explain it. Your real tickets are in the Tickets window. The Handbook (F1) has everything we did today. Good luck!", next: 'Finish' },
];
let tut: { step: number; small: boolean } | null = null;
const coachBox = h('aside', { class: 'coach', 'aria-live': 'polite' });
function startTutorial() {
  const go = () => { tut = { step: 0, small: false }; take(practice); area.append(coachBox); drawCoach(); openTickets(); };
  if (job && !job.result && !job.t.tutorial) confirmBox('Start the tutorial?', `You're working on "${job.t.subject}". That server will be thrown away.`, 'Start the tutorial', go); else go();
}
function endTutorial() { tut = null; coachBox.remove(); if (job?.t.tutorial) closeJob(); }
function coachCheck() {
  if (!tut || !job?.t.tutorial) return; let moved = false;
  for (let s = steps[tut.step]; s?.done && s.done(job); s = steps[tut.step]) { tut.step++; moved = true; }
  if (moved) { tut.small = false; drawCoach(); }
}
function drawCoach() {
  if (!tut) return; const s = steps[tut.step], last = tut.step === steps.length - 1; clear(coachBox);
  const text = h('p'); s.say.split(/`([^`]+)`/).forEach((x, i) => text.append(i % 2 ? h('code', {}, x) : x));
  coachBox.classList.toggle('small', tut.small);
  coachBox.append(h('header', {}, h('span', { class: 'face', 'aria-hidden': 'true' }, 'M'), h('b', {}, 'Mara'), h('small', {}, `${tut.step + 1} of ${steps.length}`), h('button', { class: 'quiet', title: tut.small ? 'Show' : 'Make smaller', onclick: () => { tut!.small = !tut!.small; drawCoach(); } }, tut.small ? 'Show' : '–')), text);
  const acts = h('div', { class: 'acts' });
  if (s.next) acts.append(h('button', { class: 'go', onclick: () => { if (last) endTutorial(); else { tut!.step++; drawCoach(); coachCheck(); } } }, s.next));
  if (s.show) acts.append(h('button', { onclick: () => { const w = desk.wins.filter(x => x.app === 'terminal').sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0] ?? openTerminal(); if (!w) return; w.focus(); const i = w.el.querySelector<HTMLTextAreaElement>('.term-in')!; i.value = s.show!; i.focus(); } }, 'Show me'));
  if (!last) acts.append(h('button', { class: 'quiet', onclick: () => confirmBox('Leave the tutorial?', 'You can play it again any time from Help → Tutorial.', 'Leave it', endTutorial) }, 'Leave the tutorial'));
  coachBox.append(acts);
}
Terminal.onRun = line => { if (job) { job.lines.push(line); setTimeout(coachCheck); } };
setInterval(coachCheck, 1000);

// ---------------------------------------------------------------- start
let last = performance.now();
setInterval(() => { const now = performance.now(), dt = Math.min(2, (now - last) / 1000); last = now; if (!job) return; job.m.tick(dt); if (!job.fixed && !job.result) job.seconds += dt; tickTimer(); }, 1000);
drawBar(); drawDock(); openTickets();
if (save.seen && save.news !== '0.2.0') { save.news = '0.2.0'; store(); setTimeout(() => toast('New: a tutorial with Mara (Help → Tutorial), and three new easy tickets.', startTutorial), 800); }
if (!save.seen) {
  save.news = '0.2.0';
  const d = h('dialog', { class: 'ask hello' }, h('h1', {}, h('b', {}, '>'), 'Helpdesk'), h('p', {}, 'Small companies depend on you. Something on their server breaks, they write to you, and you go in and fix it.'), h('p', {}, 'The server is pretend, so nothing you do can hurt a real computer. But it behaves like a real one, and the commands work the way they do for real.'), h('p', {}, 'New to this? The tutorial takes about ten minutes. Mara, who has looked after this server for years, shows you how it\'s done.'),
    h('div', { class: 'acts' }, h('button', { class: 'go', onclick: () => { d.close(); startTutorial(); } }, 'Start the tutorial'), h('button', { onclick: () => d.close() }, 'Skip it, show me the tickets')), h('p', { class: 'note' }, `Version ${VERSION}. Made for a computer with a keyboard.`)) as HTMLDialogElement;
  d.addEventListener('close', () => { save.seen = true; store(); d.remove(); }); document.body.append(d); d.showModal();
}
// What the menus in the app window call.
const setBig = (on: boolean) => { save.big = on; document.body.classList.toggle('big', on); store(); drawBar(); dispatchEvent(new Event('resize')); };
const setRelaxed = (on: boolean) => { save.relaxed = on; store(); drawBar(); redraw('tickets'); };
const openers: Record<string, () => unknown> = { tutorial: () => startTutorial(), tickets: () => openTickets(), terminal: () => openTerminal(), handbook: () => openHandbook(), answers: () => openAnswers() };
(window as any).helpdesk = {
  open: (app: string) => { document.querySelector<HTMLDialogElement>('dialog.hello')?.close(); openers[app]?.(); },
  busy: () => !!job && !job.result, settings: () => ({ big: save.big, relaxed: save.relaxed }), big: setBig, relaxed: setRelaxed,
  version: VERSION, get job() { return job; }, take: (id: string) => take(tickets.find(t => t.id === id)!),
};
