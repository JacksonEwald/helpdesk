// STOP: this folder has every answer in it. If you want to play, close it now.
import { GZ } from '../sim/fs.ts';
import { DAY, fmt, HOUR, MIN, type Machine } from '../sim/machine.ts';
import { runCron } from '../sim/shell.ts';
import { buildBookshop, CONFIG_ENV, debugLine, DOMAIN, night, SITE_FILE } from './bookshop.ts';
import type { Ticket } from './types.ts';

const visit = (m: Machine, path = '/', method = 'GET') => m.request({ host: DOMAIN, path, method, agent: 'Mozilla/5.0', form: method === 'POST' ? { book: '3' } : undefined });
/** Does the whole shop work for a customer? Cleans up its own test order. */
function shopWorks(m: Machine): string | null {
  const home = visit(m);
  if (!home) return "I just tried it on my phone and it still says it can't connect to the shop at all.";
  if (home.status !== 200 || home.page?.kind !== 'home') return `Something's different, but it isn't right. Now the website shows me an error page with ${home.status} on it.`;
  const n = m.db!.tables.get('orders')!.rows.length, buy = visit(m, '/checkout', 'POST');
  if (buy?.status !== 201) return 'The shop opens for me. But I tried to buy a book just now and got "Sorry, something went wrong."';
  m.db!.tables.get('orders')!.rows.splice(n);
  return null;
}
const base = { company: 'Quillfeather Books', url: DOMAIN, build: buildBookshop };

export const tickets: Ticket[] = [
  {
    ...base, id: 'QB-101', subject: 'The shop has disappeared!!', level: 'easy', from: { name: 'Odette Vane', role: 'Owner' },
    body: `Hello,

The website is gone. Not slow, GONE. I get "can't connect" on my phone and on the till computer. A customer rang to ask if we had closed down!

The internet is fine here, I'm sending you this after all. Could it be hackers?

Please hurry, it's our busiest week.

Odette`,
    ask: [
      { q: 'When did it stop working?', a: "It was fine when I opened up. I noticed about half an hour ago, when the phone started ringing." },
      { q: 'Did anyone change anything recently?', a: "Ilse was doing something to the website so we could put up bigger photos of the books. But that was only photos, so it can't be that." },
      { q: 'Are other websites working for you?', a: 'Yes, everything else is fine. Only ours.' },
      { q: 'Could it be hackers?', a: "You tell me! I haven't had any odd messages, and nobody's asked for money." },
    ],
    hints: [
      "The client sees \"can't connect\", not an error page. So nothing is answering at the front door. Which program is supposed to answer visitors? The README in your home folder says.",
      "Ask the system about that program: systemctl status nginx. Read the red lines. It tells you why it wouldn't start.",
      'sudo nginx -t checks the settings file and names the file and line. The mistake is on that line or just above it. Fix it, test again, then start the service.',
    ],
    break(m) {
      const t = m.now() - 34 * MIN, f = m.disk.node('/etc/nginx/sites-available/bookshop');
      m.disk.plant('/etc/nginx/sites-available/bookshop.old', SITE_FILE, { age: 36 * MIN });
      f.content = SITE_FILE.replace('client_max_body_size 8m;', 'client_max_body_size 25m'); f.mtime = t - 40e3;
      m.disk.plant('/home/ilse/.bash_history', 'cd /etc/nginx/sites-available\nsudo cp bookshop bookshop.old\nsudo nano bookshop\nsudo systemctl restart nginx\nexit\n', { mode: 0o600, own: 'ilse:ilse', age: 33 * MIN });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/1 ; PWD=/etc/nginx/sites-available ; USER=root ; COMMAND=nano bookshop', { t: t - 90e3 });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/1 ; PWD=/etc/nginx/sites-available ; USER=root ; COMMAND=systemctl restart nginx', { t });
      const n = m.journal.length; m.stop('nginx'); m.start('nginx', { t }); for (const l of m.journal.slice(n)) l.t = t + 300; m.services.get('nginx')!.since = t;
    },
    check(m) {
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad };
      return { ok: true, says: "It's back! Oh, thank goodness. And I just sold one of the bee books. What on earth happened?" };
    },
    causes: ['Someone attacked the website', 'The server ran out of disk space', "A typing mistake in the web server's settings stopped it from starting", 'The database was down', "The shop's internet connection was broken"], right: 2,
    answer: {
      what: "Ilse raised the photo size limit in /etc/nginx/sites-available/bookshop and missed the ; at the end of the line. A running nginx doesn't notice a mistake like that. It only reads the file when it starts or reloads, so the restart is what took the site down.",
      fix: 'Put the ; back after client_max_body_size 25m, check with sudo nginx -t, then sudo systemctl start nginx. Going back to the .old copy works too, but Ilse loses the change.',
      learn: 'Test before you restart: sudo nginx -t && sudo systemctl reload nginx. A reload with bad settings keeps the old ones running, so visitors never notice.',
      report: "Hi Odette, the website is back. It wasn't hackers. A small typing mistake went in when the photo size limit was changed this morning, and it stopped the website from starting again. I've fixed it and kept the bigger photo size. No orders or customer details were lost. I'll show Ilse a quick check that catches this kind of mistake before it can affect the shop.",
    },
  },
  {
    ...base, id: 'QB-102', subject: "People can look but they can't buy", level: 'medium', from: { name: 'Piet Aalders', role: 'Stockroom' },
    body: `Hi,

Odette's at the market, so it's me today.

The website opens and looks normal, but when people press Buy it says "Sorry, something went wrong." I tried it myself with the bee book and got the same. Haven't had a new order to pack since last night.

I turned my computer off and on, didn't help. Maybe the card company is down?

Piet`,
    ask: [
      { q: 'When did the last order come in?', a: 'Sometime last night. Normally there are five or six waiting for me in the morning.' },
      { q: 'Does it happen with every book?', a: 'Every one I tried. Looking at them is fine, buying is not.' },
      { q: 'Did anyone change anything recently?', a: 'Ilse was looking into why the website felt slow, a few days ago I think. She said she\'d "turned on more detail" somewhere, to see what it was doing. Never heard how that went.' },
      { q: 'Is the card company down?', a: 'I only guessed that. Their own page says everything is fine, now that I look.' },
    ],
    hints: [
      'Reading works and saving fails. Buy a book yourself in the browser, then straight away look at what the shop program logged: journalctl -u shop -n 20',
      'The error says what ran out. df -h shows how full the disk is. To find what filled it, work down from the top: sudo du -h -d 1 /var | sort -h, then the same inside the biggest folder.',
      "One log file is enormous because the shop is logging in debug mode. Turn that off in /opt/shop/config.env and restart the shop, or it will just fill up again. Empty the log with truncate -s 0. If you deleted it, the space only comes back when the program holding it restarts.",
    ],
    break(m) {
      const t = m.now() - 3 * DAY, f = m.disk.node('/opt/shop/config.env'), s = m.services.get('shop')!;
      f.content = CONFIG_ENV.replace('LOG_LEVEL=info', '# more detail while I look at the slow pages, Ilse\nLOG_LEVEL=debug'); f.mtime = t;
      m.disk.plant('/home/ilse/.bash_history', 'sudo nano /opt/shop/config.env\nsudo systemctl restart shop\ntail -f /var/log/shop/app.log\nexit\n', { mode: 0o600, own: 'ilse:ilse', age: 3 * DAY });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/1 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl restart shop', { t });
      const n = m.journal.length; m.stop('shop'); m.start('shop', { t }); for (const l of m.journal.slice(n)) l.t = t + 200; s.since = t;
      const log = m.disk.held.get('shop:/var/log/shop/app.log')!.node, full = m.now() - 11 * HOUR;
      log.content = Array.from({ length: 400 }, (_, i) => debugLine(full - (400 - i) * 310)).join('\n') + '\n'; log.mtime = full;
      // last night's orders that worked, then nothing
      for (let i = 0; i < 9; i++) m.log('shop', 'quill-shop', 'ERROR checkout failed: could not extend file "base/16384/16397": No space left on device', { t: full + (i + 1) * 68 * MIN, bad: true });
      const today = `/var/backups/shop/shopdb-${fmt.ymd(night(m.now(), 1))}.sql.gz`; if (night(m.now(), 1) > full) { m.disk.node(today).content = ''; m.disk.node('/var/log/shop-backup.log').content = m.disk.read('/var/log/shop-backup.log').split('\n').slice(0, -2).join('\n') + '\n'; }
      log.bulk += m.disk.free();
      // keep it truly full: fill the last block
      log.bulk += m.disk.free();
    },
    check(m) {
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad };
      if (m.services.get('shop')!.mem.debug) return { ok: false, says: "It worked! I sold two books. But I left it for a while and now it's doing exactly the same thing again. Whatever it was, it came back." };
      if (m.disk.free() < m.disk.capacity * 0.1) return { ok: false, says: 'It works, but only just. After a few orders it started failing again.' };
      return { ok: true, says: "Yes! Three orders already, and I've run out of tape. So what was it?" };
    },
    causes: ['The card company was down', "The shop program's detailed logging filled the disk", 'The database password was wrong', 'Too many people were buying at once', 'The bee book was out of stock'], right: 1,
    answer: {
      what: 'Three days ago LOG_LEVEL was set to debug in /opt/shop/config.env to look into slow pages, and nobody set it back. The shop wrote down everything it did until its log filled the disk. The database could still read, so pages worked, but it had no room to save an order.',
      fix: "Set LOG_LEVEL back to info, restart the shop, and empty /var/log/shop/app.log. If you delete the file while the shop is running, df still says full until the shop restarts, because the program still has it open. sudo lsof +L1 shows files like that.",
      learn: 'Freeing the space fixes today. Finding out why it filled up fixes next week. Good follow-ups: log rotation, and an alert when a disk passes 80%.',
      report: "Hi Piet, people can buy books again. It wasn't the card company. The shop's server had run out of space, because a detailed logging setting was left on after some testing a few days ago. Pages still opened, but new orders couldn't be saved. I've cleared the space and turned the setting off so it won't fill up again. Orders people tried to place since last night didn't go through, so you may want to mention that to Odette.",
    },
  },
  {
    ...base, id: 'QB-103', subject: 'Small question about the backups (no rush?)', level: 'medium', from: { name: 'Odette Vane', role: 'Owner' },
    body: `Hello again,

This is probably nothing. I changed a lot of prices last week and made a mess of it, so I asked Ilse to fetch an older copy from the backups.

She says the files are there, one for every night, but the recent ones are "tiny". She didn't like the look of it. The website works perfectly, so I don't think it's urgent?

Could you have a look when you have a moment.

Odette`,
    ask: [
      { q: 'Since when are the files tiny?', a: "Ilse thought about a week and a half. The older ones look normal, she said." },
      { q: 'Did anything change around then?', a: "Well, Bram stopped working for us around that time. Ilse changed some passwords that day, to be safe. She left a note about it on the server, in the root folder I think? She's very tidy." },
      { q: 'Do you still need the old prices?', a: "No no, I've typed them all in again by hand. I'd just like to know the backups work." },
      { q: 'Is the website all right?', a: "It's lovely. Orders are coming in, no complaints at all." },
    ],
    hints: [
      "Look at the files first: sudo ls -l /var/backups/shop. Then find what makes them. Jobs for the whole server are in /etc/cron.d, and that one line tells you which script runs, as which user, and where its log goes.",
      "The job's log says exactly what went wrong each night. Something the job needs changed on the day it first failed. Ask Odette what happened around then, and find the note.",
      "The backup user signs in to the database with the password in /var/backups/.pgpass, and that's still the old one. Put the new one in. Keep the file owned by backup with mode 600. Then run the job the way cron does: sudo -u backup /opt/scripts/backup.sh",
    ],
    break(m) {
      const d = m.disk, first = 11, changed = night(m.now(), first) - 9 * HOUR;
      m.db!.roles.get('backup')!.password = 'quiet-harbour-58';
      const env = d.node('/opt/shop/config.env'); m.db!.roles.get('shop')!.password = 'marble-finch-20'; env.content = CONFIG_ENV.replace('lantern-otter-41', 'marble-finch-20'); env.mtime = changed;
      m.services.get('shop')!.mem.env.DATABASE_URL = 'postgres://shop:marble-finch-20@localhost:5432/shopdb';
      d.plant('/root/password-changes.txt', `${fmt.ymd(changed)}, Ilse

Bram's last day, so I changed the database passwords.

user shop      new password: marble-finch-20     put it in /opt/shop/config.env, restarted, works
user backup    new password: quiet-harbour-58    TODO: find out where the backup job keeps it
`, { mode: 0o600, age: m.now() - changed });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/1 ; PWD=/home/ilse ; USER=postgres ; COMMAND=psql', { t: changed }); m.log('sudo', 'sudo', 'ilse : TTY=pts/1 ; PWD=/home/ilse ; USER=root ; COMMAND=nano /root/password-changes.txt', { t: changed + 6 * MIN });
      const log = d.node('/var/log/shop-backup.log'), l = log.content.split('\n').slice(0, -1), pg = d.node('/var/log/postgresql/postgresql-16-main.log');
      for (let i = first; i >= 1; i--) {
        const t = night(m.now(), i), f = d.node(`/var/backups/shop/shopdb-${fmt.ymd(t)}.sql.gz`); f.content = GZ;
        l[l.length - i] = 'pg_dump: error: connection to server at "localhost" (127.0.0.1), port 5432 failed: FATAL:  password authentication failed for user "backup"';
        pg.content += `${fmt.ymd(t)} 02:15:04 UTC [2231] backup@shopdb FATAL:  password authentication failed for user "backup"\n`;
      }
      log.content = l.join('\n') + '\n';
    },
    check(m) {
      const site = shopWorks(m); if (site) return { ok: false, says: 'Never mind the backups, now something is wrong with the website! ' + site };
      const t = m.now(), want = m.db!.tables.get('orders')!.rows.length;
      const wait = "I asked Ilse to check after the nightly run. ";
      if (!m.isUp('cron')) return { ok: false, says: wait + "She says there isn't a new file at all." };
      // anything already there is older than this run, even by less than a millisecond
      try { for (const [, n] of m.disk.list('/var/backups/shop')) n.mtime = Math.min(n.mtime, t - 1); } catch { /* the folder is gone */ }
      let ran = 0; try { for (const [n] of m.disk.list('/etc/cron.d')) ran += runCron(m, '/etc/cron.d/' + n); for (const [n] of m.disk.list('/var/spool/cron/crontabs')) ran += runCron(m, '/var/spool/cron/crontabs/' + n, n); } catch { /* the folder is gone: nothing ran */ }
      let fresh: string[] = []; try { fresh = m.disk.list('/var/backups/shop').filter(([, n]) => n.mtime >= t && n.kind === 'file').map(([, n]) => n.content); } catch { /* gone */ }
      if (!ran || !fresh.length) return { ok: false, says: wait + "She says there isn't a new file at all." };
      const text = fresh.map(x => x.replace(GZ, '')).sort((a, b) => b.length - a.length)[0], rows = /COPY public\.orders [^\n]*\n([\s\S]*?)\n\\\./.exec(text)?.[1].split('\n').length ?? 0;
      if (rows < want) return { ok: false, says: wait + "She says last night's file is as tiny as the others." };
      return { ok: true, says: wait + 'She says last night\'s file is a proper size, and she could open it and see the orders. So were we without backups that whole time?' };
    },
    causes: ['The disk was too full to save the backups', 'The nightly job was switched off', "The backup job was still using a password that had been changed", 'Bram deleted the backups', "The files are tiny because there weren't any new orders"], right: 2,
    answer: {
      what: "When Bram left, Ilse changed two database passwords. She updated the shop program but not the nightly backup job, which keeps its own copy in /var/backups/.pgpass. Every night since then the job was refused, and it left an empty file behind that looked like a backup.",
      fix: "Put the new password in /var/backups/.pgpass (owned by backup, mode 600), then run the job as its own user: sudo -u backup /opt/scripts/backup.sh. Giving the database user its old password back also makes it work, but that undoes the reason for the change.",
      learn: "A backup isn't a backup until you've opened one. This failed quietly for eleven nights, because the job only wrote its error in a log nobody read. Good follow-ups: an alert when it fails, and a test restore every month.",
      report: "Hi Odette, I'm glad you asked, because this one did matter. The nightly backups had been failing for eleven nights, since the passwords were changed when Bram left. The backup job never got the new password, so it saved empty files. I've fixed that, made a fresh backup, and checked your orders are really in it. Nothing was lost, but if the server had broken during that time, we'd have lost those days. I'd like to set up a warning for failed backups, so we hear about it the next morning.",
    },
  },
];
