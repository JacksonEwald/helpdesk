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
    ...base, id: 'QB-100', subject: 'Training day: the website shows an error', level: 'easy', tutorial: true, from: { name: 'Odette Vane', role: 'Owner' },
    body: `Hello,

Welcome to your first day looking after our server! Mara will show you around.

Funny timing: the website has just started showing a page that says "502 Bad Gateway". I have no idea what that means.

Odette`,
    ask: [
      { q: 'When did it start?', a: 'Only a few minutes ago. It was fine at opening time.' },
      { q: 'Did anyone change anything?', a: 'Ilse was copying some photos onto the server this morning. She said she had to stop the shop for a minute.' },
    ],
    hints: [
      "502 means the web server is fine, but the program behind it isn't answering. The README says which program that is.",
      'Ask the system about it: systemctl status shop.',
      "It isn't running. Start it with sudo systemctl start shop, then reload the website.",
    ],
    break(m) {
      const t = m.now() - 6 * MIN;
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl stop shop', { t: t - 1000 });
      const n = m.journal.length; m.stop('shop'); for (const l of m.journal.slice(n)) l.t = t; m.services.get('shop')!.since = t;
    },
    check(m) {
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad.replace(" it can't connect to the shop at all", ' something odd') };
      return { ok: true, says: 'It works again! That was quick. What happened?' };
    },
    causes: ['The web server had broken settings', 'The shop program had been stopped and never started again', 'The server was out of disk space', 'Someone attacked the website'], right: 1,
    answer: {
      what: 'Ilse stopped the shop program to copy some photos, and forgot to start it again. nginx was still answering visitors, but had nothing to pass them on to, so it showed 502 Bad Gateway.',
      fix: 'sudo systemctl start shop, then check the website yourself.',
      learn: "A 502 means look behind the web server. And when you stop something on purpose, start it again before you leave.",
      report: "Hi Odette, the website is working again. The shop program had been stopped this morning while photos were being copied, and it wasn't started again afterwards. I've started it and checked the shop and the checkout myself. Nothing was lost.",
    },
  },
  {
    ...base, id: 'QB-104', subject: 'New opening hours on the website, please', level: 'easy', from: { name: 'Odette Vane', role: 'Owner' },
    body: `Hello,

Summer's over, so we're back to winter hours. The website still shows the summer ones, and two people turned up at 7 last night and found us closed.

Could you change it to say exactly this, please?

Open Monday to Saturday, 10:00 to 17:00. Closed on Sundays.

Ilse set the website up, so I don't know where it's written. Sorry!

Odette`,
    ask: [
      { q: 'Where do the hours show on the website?', a: 'At the bottom of every page, under the books.' },
      { q: 'Who changed them last time?', a: 'Ilse did it in the spring. She said it was "just a little text file somewhere".' },
      { q: 'Is anything else wrong with the website?', a: 'No, it works fine. Only the hours are wrong.' },
    ],
    hints: [
      'Look at the bottom of the website in the Browser first, so you know exactly what to look for. The README in your home folder lists where things live.',
      "Search for the words you can see on the website: sudo grep -ri 'summer' /opt /var/www. Be careful: not every file you find is used by the website.",
      'The shop program shows /opt/shop/content/hours.txt. Edit it with sudo nano, save, and reload the website to check.',
    ],
    break(m) {
      const f = m.disk.node('/opt/shop/content/hours.txt'); f.content = 'Summer hours: open every day, 9:00 to 20:00.\n'; f.mtime = m.now() - 152 * DAY;
    },
    check(m) {
      const home = visit(m);
      if (home?.status === 200 && home.page?.kind === 'home') {
        const h = String(home.page.hours ?? '').replace(/\s+/g, ' ');
        if (!h) return { ok: false, says: "Now there aren't any opening hours at the bottom of the website at all." };
        if (/summer|20:00|9:00/i.test(h)) return { ok: false, says: `I just looked, and the bottom of the website still says: "${h}"` };
        if (!/10:00/.test(h) || !/17:00/.test(h) || !/sunday/i.test(h)) return { ok: false, says: `It's changed, but it isn't quite what I sent you. It says: "${h}"` };
      }
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad };
      return { ok: true, says: 'Perfect, it says the winter hours now. Where was it hiding?' };
    },
    causes: ['The website was showing an old copy stored on people\'s phones', 'Nobody had changed the hours file the shop program reads since the summer', 'The database had the wrong hours in it', 'The web server was showing the old website from /var/www/html'], right: 1,
    answer: {
      what: "The hours at the bottom of the website come from /opt/shop/content/hours.txt, and nobody had changed it since the spring. There's also an old website in /var/www/html with even older hours, but nothing uses it any more.",
      fix: 'sudo nano /opt/shop/content/hours.txt, put in the new hours, save with Ctrl+O, leave with Ctrl+X, and reload the website. The shop reads that file every time, so no restart is needed.',
      learn: "Search for the words you can see, but check the file you change is the one really in use: change it, then look. The README is worth reading first. It said where the website's words live.",
      report: "Hi Odette, the website now shows the winter hours: Monday to Saturday, 10:00 to 17:00, closed on Sundays. They're kept in a small text file on the server, and I've noted where, so next time it takes a minute. Nothing else was changed.",
    },
  },
  {
    ...base, id: 'QB-105', subject: 'Website broken since the power cut', level: 'easy', from: { name: 'Odette Vane', role: 'Owner' },
    body: `Hi,

We had a power cut on the high street earlier today, about an hour. Everything came back on: lights, the till, the internet.

But the website just says "Sorry, something went wrong." The pages with the books on don't show at all.

Is the server broken? It's in the cupboard and the lights on it are on.

Odette`,
    ask: [
      { q: 'When did the power come back?', a: 'About forty minutes ago.' },
      { q: 'Did the website work before the power cut?', a: 'Yes, perfectly. People were buying things last night.' },
      { q: 'Has anyone changed anything on the server lately?', a: "Not that I know of. Ilse might have, she's the one who does those things.", who: 'Odette Vane' },
      { q: 'Ilse, have you changed anything on the server?', a: "Not this week. A few weeks ago I tried moving the database to a new computer, then changed my mind. I put everything back the way it was, I'm sure.", who: 'Ilse Brandt' },
    ],
    hints: [
      'The website answers, but with "something went wrong", so the web server and the shop program are running. What does the shop program need? Its log will tell you: journalctl -u shop.',
      "Now look at that: systemctl status postgresql. Read the Loaded line too. What does it say about starting by itself?",
      'Start it and make sure it starts by itself after a restart: sudo systemctl enable --now postgresql. To be really sure, sudo reboot and check again.',
    ],
    break(m) {
      const weeks = m.now() - 19 * DAY;
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl disable postgresql', { t: weeks });
      m.log('postgresql', 'systemctl', 'Removed "/etc/systemd/system/multi-user.target.wants/postgresql.service".', { t: weeks + 400 });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl stop postgresql', { t: weeks + 30e3 });
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl start postgresql', { t: weeks + 3 * HOUR });
      m.services.get('postgresql')!.enabled = false;
      m.reboot({ t: m.now() - 41 * MIN, powerCut: true });
      for (let i = 0; i < 14; i++) visit(m, i % 3 ? '/' : `/book/${i % 8 + 1}`);
    },
    check(m) {
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad };
      if (!m.services.get('postgresql')!.enabled) {
        m.reboot();
        return { ok: false, says: "It worked! Then Ilse said she'd restart the server, just to be sure it comes back after a power cut. It didn't: the website says \"Sorry, something went wrong\" again." };
      }
      return { ok: true, says: "It's working. Ilse even restarted the server to test it, and it came back by itself. What happened?" };
    },
    causes: ['The power cut damaged the server', "The database wasn't set to start by itself, so it stayed off after the power came back", 'The shop program had broken settings', 'The internet connection was down'], right: 1,
    answer: {
      what: "When Ilse tried moving the database a few weeks ago, she ran systemctl disable postgresql, so it wouldn't start by itself. Then she started it again by hand, which worked until the server next restarted. The power cut was the first restart since, so everything came back except the database.",
      fix: 'sudo systemctl enable --now postgresql (or start it, and enable it). Then sudo reboot to prove it comes back by itself.',
      learn: 'start and enable are different: start is now, enable is every time the server starts. systemctl status shows both: Active for now, and enabled or disabled on the Loaded line.',
      report: "Hi Odette, the website is back, and the server wasn't damaged. One part, the database, wasn't set to start by itself, so it stayed off when the power came back. That setting was left over from some work a few weeks ago. I've switched it back, restarted the server to test it, and everything came back on its own. No orders were lost.",
    },
  },
  {
    ...base, id: 'QB-106', subject: "Website says we're closed??", level: 'easy', from: { name: 'Piet Aalders', role: 'Stockroom' },
    body: `Hi,

The website says "We're closed for maintenance. Back soon!" We are not closed, I'm standing in the shop.

Odette's not in until this afternoon. Can you sort it out?

Piet`,
    ask: [
      { q: 'Since when?', a: "No idea, I only looked this morning. A customer told me." },
      { q: 'Did anyone work on the website lately?', a: 'Ilse was changing the book prices last night, I think. She sometimes works late.', who: 'Piet Aalders' },
      { q: 'Ilse, did you do anything to the website last night?', a: "Yes, I put new prices in. I closed the website while I did it, so nobody bought anything at the old price. Did I not open it again? Oh no.", who: 'Ilse Brandt' },
    ],
    hints: [
      'Something told the shop program to say it\'s closed. Look for what changed most recently: ls -lt /opt/shop, or sudo find /opt /etc -mtime -1 -type f.',
      "Read the shop program's settings: sudo cat /opt/shop/config.env. Read the comments too.",
      "Turn the setting off or remove that line with sudo nano. A program reads its settings when it starts, so then: sudo systemctl restart shop.",
    ],
    break(m) {
      const d = new Date(m.now()); d.setDate(d.getDate() - 1); d.setHours(23, 40, 0, 0);
      const t = d.getTime(), f = m.disk.node('/opt/shop/config.env');
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=nano /opt/shop/config.env', { t: t - 60e3 });
      f.content = CONFIG_ENV + '\n# Ilse: website closed while I update the prices. Turn this off when done!\nMAINTENANCE=on\n'; f.mtime = t - 20e3;
      m.log('sudo', 'sudo', 'ilse : TTY=pts/0 ; PWD=/home/ilse ; USER=root ; COMMAND=systemctl restart shop', { t });
      const n = m.journal.length; m.stop('shop'); m.start('shop', { t }); for (const l of m.journal.slice(n)) l.t = t; m.services.get('shop')!.since = t;
      const books = m.db!.tables.get('books')!; for (const b of books.rows) b[3] = Math.round((Number(b[3]) + 1) * 100) / 100;
      m.disk.plant('/home/ilse/.bash_history', 'sudo nano /opt/shop/config.env\nsudo systemctl restart shop\nsudo -u postgres psql -d shopdb\nexit\n', { mode: 0o600, own: 'ilse:ilse', age: m.now() - t - 30 * MIN });
      for (let i = 0; i < 9; i++) visit(m, i % 3 ? '/' : `/book/${i % 8 + 1}`);
    },
    check(m) {
      const home = visit(m);
      if (home?.page?.kind === 'maintenance') return { ok: false, says: `I just looked again. It still says we're closed for maintenance.` };
      const bad = shopWorks(m); if (bad) return { ok: false, says: bad };
      if (/^\s*MAINTENANCE\s*=\s*["']?(on|true|yes|1)/im.test(m.disk.read('/opt/shop/config.env'))) return { ok: false, says: "It's open again, thanks! Ilse asked if the closed sign will come back next time the shop program restarts. Will it?" };
      return { ok: true, says: "We're open again, and Ilse's new prices are there. Thank you! What was it?" };
    },
    causes: ['Someone hacked the website', 'Ilse closed the website while she changed the prices, and it was never opened again', 'The database was down', 'The server ran out of disk space'], right: 1,
    answer: {
      what: "Last night Ilse put MAINTENANCE=on in /opt/shop/config.env and restarted the shop program, so nobody could buy at the old prices while she changed them. She forgot to turn it off again. Her comment is still in the file.",
      fix: 'Remove the MAINTENANCE line (or set it to off) with sudo nano /opt/shop/config.env, then sudo systemctl restart shop. Editing the file alone does nothing until the program restarts.',
      learn: "When something changed by itself, look for what changed recently: ls -lt, find -mtime, and the sudo lines in the journal. People's comments in files are clues too.",
      report: "Hi Piet, the website is open again. Ilse closed it last night so nobody could buy at the old prices while she updated them, and the closed sign was left on. I've switched it off and checked the new prices show and the checkout works. Nothing was lost.",
    },
  },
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
