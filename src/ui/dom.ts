// Small helpers. Text always goes in as text, never as HTML.
type Kid = Node | string | null | undefined | false;
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, any> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v; else if (k in e && k !== 'list' && k !== 'form') (e as any)[k] = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}
export const clear = (e: Element) => { while (e.firstChild) e.firstChild.remove(); };
const CLS: Record<string, string> = { '1': 'b', '2': 'dim', '31': 'red', '32': 'green', '34': 'blue', '35': 'pink', '36': 'cyan' };
/** Turn terminal colour codes into coloured spans. */
export function ansi(text: string): DocumentFragment {
  const f = document.createDocumentFragment(); let cls: string[] = [];
  for (const part of text.split(/(\x1b\[[\d;]*m)/)) {
    const m = /^\x1b\[([\d;]*)m$/.exec(part);
    if (m) { cls = m[1].split(';').flatMap(x => CLS[x] ?? []); if (m[1] === '0') cls = []; continue; }
    if (!part) continue;
    if (cls.length) f.append(h('span', { class: cls.map(c => 't-' + c).join(' ') }, part)); else f.append(part);
  }
  return f;
}
