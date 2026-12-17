// The desktop's windows: move, resize, focus, minimise, maximise, close.
import { h } from './dom.ts';
export interface Win { want: { x: number; y: number; w: number; h: number }; el: HTMLElement; body: HTMLElement; app: string; title(t: string): void; focus(): void; close(): void; min(): void; onfocus?: () => void; onclose?: () => void; hidden: boolean }
let top = 10;
export class Desk {
  root: HTMLElement; wins: Win[] = []; changed: () => void = () => {};
  constructor(root: HTMLElement) { this.root = root; addEventListener('resize', () => this.wins.forEach(w => this.fit(w))); }
  get front(): Win | undefined { return this.wins.filter(w => !w.hidden).sort((a, b) => Number(b.el.style.zIndex) - Number(a.el.style.zIndex))[0]; }
  /** Keep the whole window on the desk. It shrinks when the desk does, and grows back to the size you gave it. */
  private fit(w: Win) {
    const W = this.root.clientWidth, H = this.root.clientHeight; if (!W || !H) return;
    const wd = Math.min(w.want.w, W), ht = Math.min(w.want.h, H);
    Object.assign(w.el.style, { width: wd + 'px', height: ht + 'px', left: Math.max(0, Math.min(W - wd, w.want.x)) + 'px', top: Math.max(0, Math.min(H - ht, w.want.y)) + 'px' });
  }
  /** You moved or resized it: that's the size and place it goes back to. */
  private chose(w: Win, size: boolean) { const e = w.el; if (size) Object.assign(w.want, { w: e.offsetWidth, h: e.offsetHeight }); Object.assign(w.want, { x: e.offsetLeft, y: e.offsetTop }); this.fit(w); Object.assign(w.want, { x: e.offsetLeft, y: e.offsetTop }); }
  open(app: string, title: string, o: { w: number; h: number; x: number; y: number }): Win {
    const W = this.root.clientWidth, H = this.root.clientHeight, name = h('span', { class: 'win-title' }, title), body = h('div', { class: 'win-body' });
    const btn = (label: string, cls: string, f: () => void) => h('button', { class: 'win-btn ' + cls, title: label, 'aria-label': label, onclick: f });
    const bar = h('div', { class: 'win-bar' }, name, btn('Minimise', 'w-min', () => w.min()), btn('Maximise', 'w-max', () => max()), btn('Close', 'w-close', () => w.close()));
    const grip = h('div', { class: 'win-grip' }), el = h('section', { class: `win app-${app}`, role: 'dialog', 'aria-label': title }, bar, body, grip);
    const ww = Math.min(o.w, W - 16), hh = Math.min(o.h, H - 16), n = this.wins.filter(x => x.app === app).length * 28;
    Object.assign(el.style, { width: ww + 'px', height: hh + 'px', left: Math.max(8, Math.min(W - ww - 8, o.x + n)) + 'px', top: Math.max(8, Math.min(H - hh - 8, o.y + n)) + 'px' });
    const w: Win = { want: { x: Math.max(8, Math.min(W - ww - 8, o.x + n)), y: Math.max(8, Math.min(H - hh - 8, o.y + n)), w: o.w, h: o.h }, el, body, app, hidden: false, title: t => { name.textContent = t; },
      focus: () => { w.hidden = false; el.classList.remove('gone'); el.style.zIndex = String(++top); this.wins.forEach(x => x.el.classList.toggle('front', x === w)); w.onfocus?.(); this.changed(); },
      min: () => { w.hidden = true; el.classList.add('gone'); this.front?.focus(); this.changed(); },
      close: () => { w.onclose?.(); el.remove(); this.wins = this.wins.filter(x => x !== w); this.front?.focus(); this.changed(); } };
    const max = () => { el.classList.toggle('maxed'); w.focus(); dispatchEvent(new Event('resize')); };
    const drag = (e: PointerEvent, size: boolean, f: (dx: number, dy: number) => void) => { if (e.button) return; const x = e.clientX, y = e.clientY, t = e.currentTarget as HTMLElement; t.setPointerCapture(e.pointerId); const mv = (a: PointerEvent) => f(a.clientX - x, a.clientY - y), up = () => { t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up); this.chose(w, size); dispatchEvent(new Event('resize')); }; t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up); e.preventDefault(); };
    bar.addEventListener('pointerdown', e => { if ((e.target as HTMLElement).closest('button')) return; w.focus(); if (el.classList.contains('maxed')) return; const l = el.offsetLeft, t = el.offsetTop; drag(e, false, (dx, dy) => { el.style.left = l + dx + 'px'; el.style.top = Math.max(0, t + dy) + 'px'; }); });
    bar.addEventListener('dblclick', e => { if (!(e.target as HTMLElement).closest('button')) max(); });
    grip.addEventListener('pointerdown', e => { const a = el.offsetWidth, b = el.offsetHeight; drag(e, true, (dx, dy) => { el.style.width = Math.max(300, a + dx) + 'px'; el.style.height = Math.max(180, b + dy) + 'px'; }); });
    el.addEventListener('pointerdown', () => { if (this.front !== w) w.focus(); });
    this.root.append(el); this.wins.push(w); w.focus();
    return w;
  }
}
