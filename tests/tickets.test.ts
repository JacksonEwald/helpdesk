// SPOILERS. Plays every ticket: broken at the start, half-fixes refused, each real fix accepted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tickets } from '../src/tickets/index.ts';
import { score } from '../src/score.ts';
import { term } from './util.ts';

const open = (id: string) => { const t = tickets.find(x => x.id === id)!, m = t.build(); t.break(m); return { t, m, ...term(m) }; };
const play = (id: string, lines: string[], ok: boolean, says?: RegExp, wait = 0) => { const g = open(id); for (const l of lines) g.run(l); for (let i = 0; i < wait; i++) g.m.tick(1); const r = g.t.check(g.m); assert.equal(r.ok, ok, `${id} after ${JSON.stringify(lines)}: ${r.says}`); if (says) assert.match(r.says, says); return g; };

test('every ticket starts broken, and is complete', () => {
  for (const t of tickets) { const m = t.build(); t.break(m); assert.equal(t.check(m).ok, false, t.id); assert.ok(t.causes[t.right]); assert.equal(t.hints.length, 3); m.tick(1); }
});
test('every ticket is broken at any time of day', () => {
  for (const t of tickets) for (let h = 0; h < 24; h++) { const at = new Date(2026, 5, 10, h, 20).getTime(), m = t.build(() => at); t.break(m); assert.equal(t.check(m).ok, false, `${t.id} at ${h}:20`); }
});
const site = '/etc/nginx/sites-available/bookshop';
test('QB-101', () => {
  const g = open('QB-101'); assert.match(g.run('systemctl status nginx').out, /failed/); assert.match(g.run('sudo nginx -t').err, /bookshop:\d+/); assert.match(g.run('systemctl --failed').out, /nginx/);
  play('QB-101', ['sudo systemctl start nginx'], false); play('QB-101', [`sudo sed -i 's/25m/25m;/' ${site}`], false);
  play('QB-101', [`sudo sed -i 's/25m/25m;/' ${site}`, 'sudo systemctl start nginx'], true); play('QB-101', [`sudo cp ${site}.old ${site}`, 'sudo systemctl restart nginx'], true);
  play('QB-101', [`sudo sed -i '/25m/d' ${site}`, 'sudo systemctl start nginx'], true); play('QB-101', ['sudo rm /etc/nginx/sites-enabled/bookshop', 'sudo systemctl start nginx'], false);
});
test('QB-102', () => {
  const log = '/var/log/shop/app.log', off = "sudo sed -i 's/LOG_LEVEL=debug/LOG_LEVEL=info/' /opt/shop/config.env", re = 'sudo systemctl restart shop';
  const g = open('QB-102'); assert.match(g.run('df -h').out, /100%/); assert.match(g.run('journalctl -u shop -n 5').out, /No space left/); assert.match(g.run('sudo du -h -d 1 /var/log | sort -h | tail -n 2').out, /shop/);
  play('QB-102', [`sudo rm ${log}`], false); play('QB-102', [`sudo truncate -s 0 ${log}`], false, /came back/); play('QB-102', [off, re], false); play('QB-102', [`sudo truncate -s 0 ${log}`, off], false, /came back/); play('QB-102', [`sudo rm ${log}`, re], false, /came back/);
  play('QB-102', [`sudo truncate -s 0 ${log}`, off, re], true, undefined, 60); play('QB-102', [`sudo rm ${log}`, off, re], true); play('QB-102', [`sudo truncate -s 0 ${log}`, off, re, 'sudo systemctl stop postgresql'], false);
  // you can't edit the settings until there is room
  const e = open('QB-102'); e.run('sudo systemctl stop shop'); e.run(`sudo truncate -s 0 ${log}`); e.run(off); e.run('sudo systemctl start shop'); assert.equal(e.t.check(e.m).ok, true);
  // left alone, it really fills again
  const f = open('QB-102'); f.run(`sudo truncate -s 0 ${log}`); for (let i = 0; i < 1200; i++) f.m.tick(1); assert.match(f.run('df -h').out, /100%/);
});
test('QB-103', () => {
  const pg = '/var/backups/.pgpass', put = `sudo sed -i 's/paper-comet-77/quiet-harbour-58/' ${pg}`;
  const g = open('QB-103'); assert.match(g.run('cat /var/log/shop-backup.log').out, /password authentication failed/); assert.match(g.run('sudo cat /root/password-changes.txt').out, /quiet-harbour-58/); assert.match(g.run('sudo ls -l /var/backups/shop').out, / 20 /);
  assert.match(g.run('sudo -u backup /opt/scripts/backup.sh').err, /password authentication failed/); g.run(put); assert.match(g.run('sudo -u backup /opt/scripts/backup.sh').out, /backup ok/); assert.equal(g.t.check(g.m).ok, true);
  play('QB-103', [], false, /tiny/); play('QB-103', ['sudo -u postgres pg_dump shopdb | gzip | sudo tee /var/backups/shop/mine.sql.gz'], false); play('QB-103', [put], true);
  play('QB-103', [`echo 'localhost:5432:shopdb:backup:quiet-harbour-58' | sudo tee ${pg}`], true); play('QB-103', [put, `sudo chmod 644 ${pg}`], false); play('QB-103', [put, `sudo chown root:root ${pg}`], false);
  play('QB-103', [`sudo -u postgres psql -c "ALTER ROLE backup PASSWORD 'paper-comet-77'"`], true); play('QB-103', [put, 'sudo rm /etc/cron.d/shop-backup'], false, /new file/); play('QB-103', [put, 'sudo systemctl stop shop'], false, /website/);
  play('QB-103', [put, 'sudo systemctl stop cron'], false);
});
test('QB-100 (the tutorial)', () => {
  play('QB-100', ['systemctl start shop'], false); play('QB-100', ['sudo systemctl start shop'], true); play('QB-100', ['sudo systemctl restart shop'], true);
});
test('QB-104', () => {
  const f = '/opt/shop/content/hours.txt', right = "echo 'Open Monday to Saturday, 10:00 to 17:00. Closed on Sundays.' | sudo tee ";
  const g = open('QB-104'); assert.match(g.run('cat ~/README.txt').out, /content/); assert.match(g.run('curl -s http://localhost').out, /Summer hours/);
  play('QB-104', [right + f], true); play('QB-104', [`echo 'Mon-Sat 10:00-17:00, closed Sunday' | sudo tee ${f}`], true);
  play('QB-104', [right + '/var/www/html/index.html'], false, /still says/); play('QB-104', [`sudo rm ${f}`], false, /any opening hours/);
  play('QB-104', [`sudo sed -i 's/9:00/10:00/' ${f}`], false, /still says/); play('QB-104', [`echo 'Open soon' | sudo tee ${f}`], false, /quite/);
  play('QB-104', [`sudo truncate -s 0 ${f}`], false); play('QB-104', [right + f, `sudo chmod 600 ${f}`, `sudo chown root:root ${f}`], false, /any opening hours/);
});
test('QB-105', () => {
  const g = open('QB-105'); assert.match(g.run('journalctl -u shop -n 2').out, /database/); assert.match(g.run('systemctl status postgresql').out, /disabled/); assert.match(g.run('uptime').out, /up\s+0:4/);
  play('QB-105', ['sudo systemctl start postgresql'], false, /restart the server/); play('QB-105', ['sudo systemctl enable postgresql'], false); play('QB-105', ['sudo reboot'], false);
  play('QB-105', ['sudo systemctl enable --now postgresql'], true); play('QB-105', ['sudo systemctl start postgresql', 'sudo systemctl enable postgresql'], true); play('QB-105', ['sudo systemctl enable postgresql', 'sudo reboot'], true);
  // the half-fix really restarts the server, and the site really breaks again
  const h = open('QB-105'); h.run('sudo systemctl start postgresql'); h.t.check(h.m); assert.equal(h.m.isUp('postgresql'), false); assert.equal(h.m.isUp('shop'), true);
});
test('QB-106', () => {
  const f = '/opt/shop/config.env', re = 'sudo systemctl restart shop';
  const g = open('QB-106'); assert.match(g.run(`sudo cat ${f}`).out, /MAINTENANCE=on/); assert.match(g.run('sudo find /opt -mtime -1 -type f').out, /config.env/);
  play('QB-106', [`sudo sed -i '/MAINTENANCE/d' ${f}`], false, /still says/); play('QB-106', [re], false, /still says/);
  play('QB-106', [`sudo sed -i '/MAINTENANCE/d' ${f}`, re], true); play('QB-106', [`sudo sed -i 's/MAINTENANCE=on/MAINTENANCE=off/' ${f}`, re], true);
  play('QB-106', [`sudo rm ${f}`, re], false); play('QB-106', [`sudo sed -i 's/^MAINTENANCE/# MAINTENANCE/' ${f}`, re], true);
});
test('reboot', () => {
  const g = open('QB-101'); assert.match(g.run('reboot').err, /sudo/); assert.match(g.run('shutdown now').err, /won't turn the server off/);
  g.run(`sudo sed -i 's/25m/25m;/' ${site}`); g.run('sudo reboot'); assert.equal(g.m.isUp('nginx'), true); assert.match(g.run('uptime').out, /up\s+0:00/); assert.equal(g.t.check(g.m).ok, true);
});
test('points', () => { const o = { level: 'easy' as const, seconds: 60, hints: 0, cause: true, report: '', relaxed: false, tries: 1 }; assert.equal(score(o).total, 500); assert.equal(score({ ...o, hints: 2 }).total, 350); assert.ok(score({ ...o, seconds: 9999 }).total >= 250); });
