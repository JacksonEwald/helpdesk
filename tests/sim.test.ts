import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBookshop, DOMAIN } from '../src/tickets/bookshop.ts';
import { commands } from '../src/sim/commands.ts';
import { term } from './util.ts';

const fresh = () => { const m = buildBookshop(); return { m, ...term(m) }; };
test('a healthy shop answers', () => {
  const { m, run } = fresh();
  assert.match(run('curl -s http://localhost').out, /Winter Bees/);
  assert.match(run('curl -I http://quillfeather.test').out, /^HTTP\/1.1 200 OK/);
  assert.match(run('curl -s localhost:3000/health').out, /"status":"ok"/);
  assert.equal(m.request({ host: DOMAIN, path: '/checkout', method: 'POST', form: { book: '2' } })!.status, 201);
  assert.equal(m.request({ host: DOMAIN, path: '/', port: 3000 }), null, 'the shop program is not reachable from outside');
  for (const s of m.services.values()) assert.equal(s.active, 'active', s.name);
});
test('permissions are real', () => {
  const { run } = fresh();
  assert.match(run('cat /root/x').err, /Permission denied/);
  assert.match(run('ls /var/backups/shop').err, /Permission denied/);
  assert.match(run('cat /opt/shop/config.env').err, /Permission denied/);
  assert.match(run('sudo cat /opt/shop/config.env').out, /PORT=3000/);
  assert.match(run('echo x > /etc/hosts').err, /Permission denied/);
  assert.match(run('sudo echo x > /etc/hosts').err, /Permission denied/);
  assert.equal(run('echo "127.0.0.1 x" | sudo tee -a /etc/hosts').code, 0);
  assert.match(run('systemctl restart nginx').err, /Interactive authentication required/);
  assert.match(run('sudo -u shop cat /etc/shadow').err, /Permission denied/);
});
test('becoming another user and coming back', () => {
  const { sh, run } = fresh();
  run('sudo -i'); assert.equal(run('whoami').out, 'root\n'); assert.equal(sh.prompt().end, '#');
  run('su - postgres'); assert.equal(run('whoami').out, 'postgres\n'); assert.match(run('psql -d shopdb -c "SELECT count(*) FROM orders"').out, / 84\n/);
  run('exit'); assert.equal(run('whoami').out, 'root\n'); run('exit'); assert.equal(run('whoami').out, 'tech\n');
  run('sudo su - postgres'); assert.equal(run('whoami').out, 'postgres\n'); run('exit'); assert.equal(run('whoami').out, 'tech\n');
});
test('the parts depend on each other', () => {
  const { m, run } = fresh(); const code = () => run('curl -s -o /dev/null -w "%{http_code}" localhost').out;
  run('sudo systemctl stop postgresql'); assert.equal(code(), '500'); run('sudo systemctl start postgresql'); assert.equal(code(), '200');
  run('sudo systemctl stop shop'); assert.equal(code(), '502'); assert.match(run('cat /var/log/nginx/error.log').out, /Connection refused/); run('sudo systemctl start shop'); assert.equal(code(), '200');
  run("sudo sed -i 's/PORT=3000/PORT=3001/' /opt/shop/config.env"); assert.equal(code(), '200', 'not until a restart'); run('sudo systemctl restart shop'); assert.equal(code(), '502');
  run("sudo sed -i 's/PORT=3001/PORT=80/' /opt/shop/config.env"); assert.equal(run('sudo systemctl restart shop').code, 1); assert.match(run('systemctl status shop').out, /EACCES/);
  run("sudo sed -i 's/PORT=80/PORT=3000/' /opt/shop/config.env; sudo systemctl start shop"); assert.equal(code(), '200');
  run('sudo rm /etc/nginx/sites-enabled/bookshop && sudo systemctl reload nginx'); assert.equal(m.request({ host: DOMAIN, path: '/' }), null);
});
test('nginx complains like nginx', () => {
  const site = '/etc/nginx/sites-available/bookshop';
  for (const [edit, want] of [
    ["s/listen 80 default_server;/listen 80 default_server/", /invalid parameter "server_name" in \/etc\/nginx\/sites-enabled\/bookshop:4/], ['s/proxy_pass/proxy_pas/', /unknown directive "proxy_pas" in .*:11/],
    ['s/listen 80/listen 99999/', /invalid port/], ['$d', /unexpected end of file, expecting "}"/], ['s/127.0.0.1:3000/shopp:3000/', /host not found in upstream "shopp"/],
  ] as [string, RegExp][]) { const { run } = fresh(); run(`sudo sed -i '${edit}' ${site}`); const r = run('sudo nginx -t'); assert.match(r.err, want); assert.equal(r.code, 1); assert.equal(run('sudo systemctl reload nginx').code, 1); assert.equal(run('curl -s -o /dev/null -w "%{http_code}" localhost').out, '200', 'old settings keep working'); }
});
test('a full disk behaves like one, and deleted files stay until let go', () => {
  const { m, run } = fresh(); const big = m.disk.held.get('shop:/var/log/shop/app.log')!.node; big.bulk += m.disk.free(); big.bulk += m.disk.free();
  assert.match(run('df -h /').out, /100%/); assert.match(run('echo x > ~/note').err, /No space left/);
  run('sudo rm /var/log/shop/app.log'); assert.match(run('df -h').out, /100%/); assert.match(run('sudo lsof +L1').out, /app\.log \(deleted\)/);
  run('sudo systemctl restart shop'); assert.doesNotMatch(run('df -h').out, /100%/); assert.equal(run('sudo lsof +L1').code, 1); assert.equal(run('echo x > ~/note').code, 0);
});
test('du, df and find agree', () => {
  const { m, run } = fresh(); const du = Number(run('sudo du -s /').out.split('\t')[0]) * 1024; assert.equal(du, m.disk.used());
  assert.match(run('sudo find / -size +1G').out, /system-libraries/);
});
test('the editor saves as the right person', () => {
  const { m, run } = fresh();
  const a = run('nano /etc/hosts', true).ask!; assert.ok(a.kind === 'edit' && a.locked && a.save(a.path, 'x') === 'Permission denied');
  const b = run('sudo nano /etc/hosts', true).ask!; assert.ok(b.kind === 'edit' && !b.locked && b.save(b.path, 'new\n') === null); assert.equal(m.disk.read('/etc/hosts'), 'new\n');
  assert.equal(m.disk.node('/etc/hosts').owner, 'root');
});
test('the database', () => {
  const { run } = fresh(); const q = (s: string) => run(`sudo -u postgres psql -d shopdb -c "${s}"`);
  assert.match(q("SELECT title, stock FROM books WHERE stock < 5 ORDER BY stock").out, /The Ninth Harbour +\| +2\n/); assert.match(q("UPDATE books SET stock = 9 WHERE id = 1").out, /UPDATE 1/); assert.match(q('SELECT nope FROM books').err, /column "nope" does not exist/);
  assert.match(q('DROP TABLE books').err, /real SQL, but/); assert.match(run('psql').err, /role "tech" does not exist/); assert.match(run('PGPASSWORD=wrong psql -h localhost -U shop shopdb -c "SELECT 1"').err, /password authentication failed/);
  assert.match(run('PGPASSWORD=lantern-otter-41 psql -h localhost -U shop shopdb -c "SELECT 1"').out, /1 row/);
});
test('wrecking the server has consequences, not crashes', () => {
  const { m, run } = fresh(); run('sudo rm -rf --no-preserve-root /'); assert.match(run('ls').err, /command not found/); assert.equal(run('echo still here').out, 'still here\n'); run('cd /'); m.tick(5); m.request({ host: DOMAIN, path: '/' });
});
test('every command copes with no arguments, nonsense and a missing file', () => {
  for (const n of Object.keys(commands)) for (const a of ['', '--nonsense', '-Z', '/nope', '/etc', "''"]) { const { m, run } = fresh(); for (const tty of [false, true]) assert.doesNotThrow(() => run(`${n} ${a}`, tty), `${n} ${a}`); m.tick(1); }
});
test('missing tools are honest', () => { const { run } = fresh(); assert.match(run('vim x').err, /real command, but it isn't in this game/); assert.match(run('flibble').err, /command not found/); });
test('tab completion', () => { const { sh } = fresh(); assert.deepEqual(sh.complete('cat /etc/ngi').options, ['/etc/nginx/']); assert.deepEqual(sh.complete('sudo systemctl restart ngi').options, ['nginx ']); assert.ok(sh.complete('jour').options.includes('journalctl ')); });
