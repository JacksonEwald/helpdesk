// Folds the built game into one page, dist/helpdesk.html, that works by double-clicking it.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const dir = 'dist/web/assets/', files = readdirSync(dir);
const js = files.filter(f => f.endsWith('.js')), css = files.filter(f => f.endsWith('.css'));
if (js.length !== 1 || css.length !== 1) throw new Error(`expected one script and one stylesheet, got ${files}`);
let html = readFileSync('dist/web/index.html', 'utf8').replace(/\s*<script[^>]*src=[^>]*><\/script>/, '').replace(/\s*<link rel="stylesheet"[^>]*>/, '');
html = html.replace('</head>', () => `<style>${readFileSync(dir + css[0], 'utf8')}</style>\n</head>`);
html = html.replace('</body>', () => `<script>${readFileSync(dir + js[0], 'utf8').replace(/<\/script/g, '<\\/script')}</script>\n</body>`);
writeFileSync('dist/helpdesk.html', html);
console.log(`dist/helpdesk.html ${(html.length / 1024).toFixed(0)} KB`);
