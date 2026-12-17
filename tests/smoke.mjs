// SPOILERS. Plays the first ticket in a real browser, from the file itself, with a real keyboard.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const shots = 'test-output'; mkdirSync(shots, { recursive: true });
let n = 0, bad = 0; const ok = (what, v) => { n++; if (!v) { bad++; console.log('FAIL', what); } };
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1360, height: 820 } }), p = await ctx.newPage(), errors = [], net = [];
p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) net.push(r.url()); }); p.on('dialog', d => d.accept());
await p.goto(pathToFileURL('dist/helpdesk.html').href);
const shot = x => p.screenshot({ path: `${shots}/${x}.png` }), term = () => p.locator('.app-terminal.front .term'), text = () => term().innerText();
const type = async l => { await p.keyboard.type(l); await p.keyboard.press('Enter'); await p.waitForTimeout(30); }, btn = (x, o = {}) => p.getByRole('button', { name: x, ...o });
ok('welcome', await p.locator('.hello').isVisible()); await shot('1-welcome'); await btn('Show me the tickets').click();
ok('three tickets', (await p.locator('.side .row').count()) === 3); ok('no terminal without a ticket', await btn('Terminal', { exact: true }).isDisabled()); await shot('2-tickets');
await btn('Take this ticket').click(); await p.waitForTimeout(150);
ok("browser can't connect", await p.locator('.web').getByText("Can't connect").isVisible()); ok('terminal connected', /Connecting to tech@books-web01/.test(await text()));
await type('systemctl status nginx'); ok('status shows failed', /failed/.test(await text())); await type('ls /etc/ngi\t'); await p.keyboard.press('Control+c');
await p.keyboard.type('cat /etc/ngi'); await p.keyboard.press('Tab'); await p.keyboard.type('sites-e'); await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); ok('tab completion', /client_max_body_size/.test(await text()));
await shot('3-working');
await p.keyboard.press('ArrowUp'); ok('history', /sites-enabled/.test(await p.locator('.app-terminal .term-in').inputValue())); await p.keyboard.press('Control+c');
await type('journalctl'); ok('pager or text opens', await p.locator('.pager').isVisible() || /Starting/.test(await text())); if (await p.locator('.pager').isVisible()) { await p.keyboard.type('/nginx'); await p.keyboard.press('Enter'); ok('pager search', (await p.locator('.pager mark').count()) > 0); await p.keyboard.press('q'); }
await type('tail -f /var/log/nginx/access.log'); await p.waitForTimeout(500); await p.keyboard.press('Control+c'); await type('echo back'); ok('Ctrl+C leaves tail -f', /\nback/.test(await text()));
// tell them too early
await btn('Tickets', { exact: true }).click(); await btn('Hint 1 of 3 (costs 15%)').click(); ok('hint', await p.locator('.hint').count() === 1); await btn("Tell them it's fixed").click(); await p.waitForTimeout(1900); ok('not fixed yet', /can't connect/.test(await p.locator('.chat').innerText())); await btn('Did anyone change anything recently?').click(); await p.waitForTimeout(900); ok('answers', /bigger photos/.test(await p.locator('.chat').innerText())); await shot('4-messages');
// fix it in nano
await p.locator('.dock').getByRole('button', { name: 'Terminal', exact: true }).click(); await type('sudo nano /etc/nginx/sites-available/bookshop'); ok('nano opens', await p.locator('.edit').isVisible());
await p.locator('.edit').evaluate(e => { const i = e.value.indexOf('25m') + 3; e.focus(); e.setSelectionRange(i, i); }); await p.keyboard.type(';'); await shot('5-nano'); await p.keyboard.press('Control+x'); ok('asks to save', await p.getByText('Save modified buffer?').isVisible()); await p.keyboard.press('y'); await p.waitForTimeout(50); ok('nano closes', !(await p.locator('.edit').count()));
await type('sudo nginx -t'); ok('config ok', /test is successful/.test(await text())); await type('sudo systemctl start nginx'); await type('sudo -u postgres psql -d shopdb'); await type('SELECT id, title FROM books'); await type('LIMIT 2;'); ok('psql over two lines', /2 rows/.test(await text())); await type('\\q');
await btn('Browser', { exact: true }).click(); await btn('Reload').click(); ok('shop is up', (await p.locator('.book').count()) === 8); await p.locator('.web').getByRole('link', { name: 'Winter Bees' }).click(); await shot('6-shop'); await btn('Buy this book').click(); ok('can buy', await p.locator('.web').getByText('Thank you!').isVisible());
await btn('Messages', { exact: true }).click(); await btn("It's fixed. Can you try it?").click(); await p.waitForTimeout(3600); ok('report opens', await p.getByText('What was the real cause?').isVisible());
await p.getByLabel(/typing mistake/).check(); await p.locator('.notes').fill('Hi Odette, the website is working again. A small typing mistake in a settings file stopped it from starting. Nothing was lost, and we will check settings before restarting next time.'); await shot('7-report'); await btn('Close the ticket').click();
ok('result', await p.getByText('You found the real cause.').isVisible()); await shot('8-result'); await btn('Back to the tickets').click(); ok('points saved', /solved, \d+ pts/.test(await p.locator('.side').innerText()));
await btn('Handbook', { exact: true }).click(); await btn('Who may read this?').click(); await shot('9-handbook');
await p.reload(); ok('progress survives a reload', /solved/.test(await p.locator('.side').innerText()) && !(await p.locator('.hello').count()));
// the other two open and look broken; a mouse can move and resize windows
for (const [i, s] of [[1, /buy/], [2, /backups/]]) { await p.locator('.side .row').nth(i).click(); await btn('Take this ticket').click(); ok('ticket ' + i, s.test(await p.locator('.now').innerText())); await type('df -h'); await type('help'); ok('long output scrolls to the end', await term().evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight < 4)); await btn('Tickets', { exact: true }).click(); await btn('Give up').click(); await p.locator('dialog').getByRole('button', { name: 'Give up' }).click(); ok('shows the answer', await p.getByText('What was wrong', { exact: true }).isVisible()); await btn('Back to the tickets').click(); }
const box = await p.locator('.app-tickets').boundingBox(); await p.mouse.move(box.x + 200, box.y + 15); await p.mouse.down(); await p.mouse.move(box.x + 320, box.y + 95, { steps: 4 }); await p.mouse.up(); const after = await p.locator('.app-tickets').boundingBox(); ok('drag a window', Math.abs(after.x - box.x - 120) < 3);
await p.setViewportSize({ width: 1000, height: 620 }); ok('windows stay reachable', await p.locator('.app-tickets .win-bar').isVisible()); ok('no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await shot('10-small'); await p.setViewportSize({ width: 390, height: 800 }); await shot('11-phone');
ok('no errors: ' + errors.join(' | '), !errors.length); ok('no network: ' + net.join(), !net.length);
console.log(`${n - bad}/${n} browser checks`); await b.close(); process.exit(bad ? 1 : 0);
