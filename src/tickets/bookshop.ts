// Quillfeather Books, a made-up bookshop with one server. This is the healthy version. Tickets break it.
import { Database } from '../sim/db.ts';
import { commands, dbLogin, isHere } from '../sim/commands.ts';
import { FsError, GZ, normalize } from '../sim/fs.ts';
import { DAY, fmt, HOUR, Machine, MIN, type Request, type Response, type Service } from '../sim/machine.ts';
import { nginxConfig, type Site } from '../sim/nginx.ts';

export const DOMAIN = 'quillfeather.test';
const GB = 1024 ** 3, MB = 1024 ** 2;

export const SITE_FILE = `# Quillfeather Books: the shop website
server {
    listen 80 default_server;
    server_name quillfeather.test www.quillfeather.test;

    access_log /var/log/nginx/access.log;
    error_log /var/log/nginx/error.log;
    client_max_body_size 8m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
`;
export const HOURS = 'Open Monday to Saturday, 10:00 to 17:00. Closed on Sundays.\n';
export const CONFIG_ENV = `# Settings for the shop program. Restart it after a change: systemctl restart shop
PORT=3000
DATABASE_URL=postgres://shop:lantern-otter-41@localhost:5432/shopdb
LOG_LEVEL=info
SHOP_NAME="Quillfeather Books"
`;
const BOOKS: [string, string, number, number][] = [
  ['The Lamplighter of Sorrel Street', 'Maud Ferrin', 18.5, 12], ['Tides and Other Arguments', 'Ivo Kestrel', 22, 4], ['A Field Guide to Quiet', 'Nell Harrow', 16.95, 21],
  ['Saltbox', 'T. R. Okonjo', 19.99, 7], ['The Clockmaker\'s Apprentice Goes Home', 'Maud Ferrin', 21.5, 9], ['Winter Bees', 'Ansel Dray', 14.25, 30],
  ['How to Mend Almost Anything', 'Greta Lund', 27, 15], ['The Ninth Harbour', 'Ivo Kestrel', 20, 2],
];
const PEOPLE = ['Arlo Finch', 'Beatrix Noll', 'Caspar Wren', 'Dilys Penhale', 'Emeka Udo', 'Freya Lindt', 'Goran Pavic', 'Hattie Moss', 'Idris Vaughan', 'Juno Albright', 'Kit Sorensen', 'Leonie Marsh'];

function shop(m: Machine, r: Request): Response {
  const s = m.services.get('shop')!;
  const reply = (status: number, body: string, page: any, type = 'text/html; charset=utf-8'): Response => {
    const line = `${new Date(m.now()).toISOString().slice(0, 19)}Z ${status >= 500 ? 'ERROR' : 'INFO '} ${r.method} ${r.path} ${status}`;
    m.append(s, '/var/log/shop/app.log', line);
    return { status, body: body + '\n', headers: { 'Content-Type': type, 'X-Powered-By': 'quill-shop' }, page };
  };
  const url = /^postgres:\/\/(\w+):([^@]*)@([\w.]+)(?::(\d+))?\/(\w+)$/.exec(s.mem.env.DATABASE_URL ?? '');
  let why: string | null = null;
  if (!url) why = 'DATABASE_URL is missing or not valid';
  else if ((url[4] ?? '5432') !== '5432' || !isHere(m, url[3])) why = `connect ECONNREFUSED ${url[3]}:${url[4] ?? 5432}`;
  else { why = dbLogin(m, { role: url[1], password: url[2], tcp: true, os: 'shop' }); if (why) why = why.split('failed: ').pop()!.split('\n')[0]; else if (url[5] !== m.db!.name) why = `database "${url[5]}" does not exist`; }
  const oops = (what: string, reason: string) => { m.log('shop', 'quill-shop', `ERROR ${what}: ${reason}`, { bad: true }); return reply(500, '<h1>Sorry, something went wrong.</h1>', { kind: 'error' }); };
  if (r.path === '/health') return reply(why ? 503 : 200, JSON.stringify({ status: why ? 'error' : 'ok', database: why ? 'unreachable' : 'ok' }), { kind: 'text' }, 'application/json');
  if (why) return oops('cannot reach the database', why);
  const q = (sql: string) => { const x = m.db!.run(sql, url![1]); if (x.error) throw new Error(x.error.replace(/^ERROR:\s+/, '').split('\n')[0]); return x; };
  const name = String(s.mem.env.SHOP_NAME ?? 'Shop');
  // The opening hours at the bottom of every page. The shop reads the file each time, so a change shows straight away.
  let hours = ''; try { hours = m.disk.read('/opt/shop/content/hours.txt', m.cred('shop')).trim(); } catch { /* no hours shown */ }
  if (/^(on|true|yes|1)$/i.test(String(s.mem.env.MAINTENANCE ?? ''))) return reply(503, `<h1>${name}</h1>\n<p>We're closed for maintenance. Back soon!</p>`, { kind: 'maintenance', name, hours });
  try {
    const one = /^\/book\/(\d+)$/.exec(r.path);
    if (r.path === '/' || one) {
      const rows = q(`SELECT id, title, author, price, stock FROM books ${one ? `WHERE id = ${one[1]}` : 'ORDER BY id'}`).rows!;
      if (one && !rows.length) return reply(404, '<h1>No such book</h1>', { kind: 'missing', name });
      const books = rows.map(b => ({ id: b[0], title: b[1], author: b[2], price: b[3], stock: b[4] }));
      return reply(200, `<h1>${name}</h1>\n<ul>\n${books.map(b => `  <li>${b.title}, ${b.author}: $${Number(b.price).toFixed(2)}</li>`).join('\n')}\n</ul>${hours ? `\n<footer>${hours}</footer>` : ''}`, { kind: one ? 'book' : 'home', name, books, hours });
    }
    if (r.path === '/checkout' && r.method === 'POST') {
      const id = Number(r.form?.book ?? 1), b = q(`SELECT price FROM books WHERE id = ${id || 0}`).rows![0];
      if (!b) return reply(400, '<h1>No such book</h1>', { kind: 'missing', name });
      q(`INSERT INTO orders (customer_id, book_id, qty, total, status, placed_at) VALUES (1, ${id}, 1, ${b[0]}, 'paid', '${fmt.ymd(m.now())} ${fmt.hms(m.now())}')`);
      const n = q('SELECT max(id) FROM orders').rows![0][0];
      return reply(201, `<h1>Thank you! Order ${n} is on its way.</h1>`, { kind: 'thanks', name, order: n, hours });
    }
  } catch (e) { return oops(r.path === '/checkout' ? 'checkout failed' : 'page failed', (e as Error).message); }
  return reply(404, '<h1>Page not found</h1>', { kind: 'missing', name, hours });
}
function web(m: Machine, r: Request): Response | null {
  const on = m.listening().filter(p => p.port === r.port && (r.agent?.startsWith('curl') || p.addr === '0.0.0.0'))[0];
  if (!on) return null;
  if (on.name === 'shop') return shop(m, r);
  if (on.name !== 'nginx') return null;
  const s = m.services.get('nginx')!, sites = (s.mem.sites as Site[]).filter(x => x.listen === r.port), site = sites.find(x => x.names.includes(r.host)) ?? sites[0];
  const err = (status: number, title: string): Response => ({ status, body: `<html>\n<head><title>${status} ${title}</title></head>\n<body>\n<center><h1>${status} ${title}</h1></center>\n<hr><center>nginx/1.24.0 (Ubuntu)</center>\n</body>\n</html>\n`, headers: { 'Content-Type': 'text/html' }, page: { kind: 'nginx', status, title } });
  const loc = [...site.locations].sort((a, b) => b.path.length - a.path.length).find(l => r.path.startsWith(l.path));
  let out: Response;
  if (loc?.proxy) {
    const port = Number(/:(\d+)/.exec(loc.proxy.replace(/^https?:\/\//, ''))?.[1] ?? 80), up = m.listening().find(p => p.port === port && p.name === 'shop');
    if (up) out = shop(m, r);
    else { out = err(502, 'Bad Gateway'); m.append(s, '/var/log/nginx/error.log', `${fmt.ymd(m.now()).replace(/-/g, '/')} ${fmt.hms(m.now())} [error] ${s.pid + 1}#${s.pid + 1}: *${m.journal.length} connect() failed (111: Connection refused) while connecting to upstream, client: 198.51.100.23, server: ${site.names[0] ?? ''}, request: "${r.method} ${r.path} HTTP/1.1", upstream: "${loc.proxy}${r.path}", host: "${r.host}"`); }
  } else {
    const root = loc?.root || site.root, p = normalize(root + (r.path.endsWith('/') ? r.path + 'index.html' : r.path));
    try { out = { status: 200, body: m.disk.read(p, m.cred('www-data')), headers: { 'Content-Type': 'text/html' }, page: { kind: 'static' } }; } catch (e) { out = (e as FsError).code === 'EACCES' ? err(403, 'Forbidden') : err(404, 'Not Found'); }
  }
  out = { ...out, headers: { Server: 'nginx/1.24.0 (Ubuntu)', Date: new Date(m.now()).toUTCString(), ...out.headers } };
  const ip = r.agent?.startsWith('curl') ? '127.0.0.1' : `198.51.100.${(m.journal.length * 37 + Math.floor(m.now() / 1000)) % 250 + 1}`;
  m.append(s, '/var/log/nginx/access.log', `${ip} - - [${fmt.clf(m.now())}] "${r.method} ${r.path} HTTP/1.1" ${out.status} ${out.body.length} "-" "${r.agent ?? 'Mozilla/5.0'}"`);
  return out;
}

export function buildBookshop(now?: () => number): Machine {
  const m = new Machine({ hostname: 'books-web01', ip: '10.20.0.5', capacity: 40 * GB, now, upFor: 23 * DAY + 5 * HOUR }), d = m.disk, t0 = m.now();
  m.user('root', 0, { home: '/root', shell: '/bin/bash', gecos: 'root' });
  m.user('www-data', 33, { home: '/var/www' }); m.user('backup', 34, { home: '/var/backups' }); m.user('syslog', 107, { home: '/home/syslog', groups: ['adm'] }); m.user('postgres', 114, { home: '/var/lib/postgresql', shell: '/bin/bash', gecos: 'PostgreSQL administrator' });
  m.user('tech', 1000, { shell: '/bin/bash', groups: ['adm', 'sudo'], gecos: 'Helpdesk' }); m.user('shop', 1001, { home: '/opt/shop', gecos: 'Shop program' }); m.user('ilse', 1002, { shell: '/bin/bash', groups: ['adm', 'sudo'], gecos: 'Ilse Brandt' });

  // ---- the system
  for (const x of ['/boot', '/dev', '/etc', '/home', '/mnt', '/opt', '/proc', '/run', '/srv', '/sys', '/usr/lib', '/usr/share/doc', '/var/lib', '/var/spool/cron/crontabs', '/var/www/html']) d.plantDir(x);
  d.plantDir('/tmp', { mode: 0o1777 }); d.plantDir('/var/tmp', { mode: 0o1777 }); d.plantDir('/root', { mode: 0o700 }); d.plantDir('/home/tech', { mode: 0o750, own: 'tech:tech' }); d.plantDir('/home/ilse', { mode: 0o750, own: 'ilse:ilse' });
  d.symlink('usr/bin', '/bin'); d.symlink('usr/bin', '/sbin'); d.symlink('usr/lib', '/lib');
  for (const [n, c] of Object.entries(commands)) if (!c.builtin) d.plant('/usr/bin/' + n, '\x7fELF', { mode: 0o755, bulk: 90_000 + n.length * 7000, age: 200 * DAY });
  d.plant('/usr/bin/bash', '\x7fELF', { mode: 0o755, bulk: 1_400_000, age: 200 * DAY }); d.plant('/usr/lib/system-libraries', '\x7fELF', { bulk: 3.1 * GB, age: 200 * DAY }); d.plant('/usr/share/doc/everything', '', { bulk: 410 * MB, age: 200 * DAY }); d.plant('/boot/vmlinuz-6.8.0-50-generic', '\x7fELF', { bulk: 14 * MB });
  d.plant('/etc/hostname', 'books-web01\n'); d.plant('/etc/hosts', `127.0.0.1 localhost\n127.0.1.1 books-web01\n127.0.0.1 ${DOMAIN} www.${DOMAIN}\n`);
  d.plant('/etc/os-release', 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\n');
  d.plant('/etc/passwd', [...m.users.values()].map(u => `${u.name}:x:${u.uid}:${u.uid}:${u.gecos}:${u.home}:${u.shell}\n`).join('')); d.plant('/etc/group', [...m.groups()].map(([n, g]) => `${n}:x:${g.gid}:${g.members.join(',')}\n`).join(''));
  d.plant('/etc/shadow', [...m.users.keys()].map(u => `${u}:!:20000:0:99999:7:::\n`).join(''), { mode: 0o640, own: 'root:root' });
  d.plant('/etc/motd', `Quillfeather Books: shop server\nWebsite, database and backups all live on this one machine.\n`);
  d.plant('/home/tech/README.txt', `Quillfeather Books, server notes for the helpdesk

Website      nginx (port 80), passes visitors on to the shop program
Shop program "shop" service, port 3000, lives in /opt/shop
Words on the site /opt/shop/content
Database     PostgreSQL, the database is called shopdb
Backups      every night, into /var/backups/shop
Logs         /var/log, or use journalctl

You have sudo. Please be careful with it.
`, { own: 'tech:tech', age: 60 * DAY });

  // ---- nginx
  d.plant('/etc/nginx/nginx.conf', `user www-data;\nworker_processes auto;\npid /run/nginx.pid;\n\nevents {\n    worker_connections 768;\n}\n\nhttp {\n    sendfile on;\n    include /etc/nginx/mime.types;\n    default_type application/octet-stream;\n    gzip on;\n\n    include /etc/nginx/conf.d/*.conf;\n    include /etc/nginx/sites-enabled/*;\n}\n`, { age: 200 * DAY });
  d.plant('/etc/nginx/mime.types', 'types {\n    text/html html htm;\n    text/css css;\n    image/png png;\n}\n', { age: 200 * DAY }); d.plantDir('/etc/nginx/conf.d'); d.plantDir('/etc/nginx/sites-enabled');
  d.plant('/etc/nginx/sites-available/bookshop', SITE_FILE, { age: 160 * DAY }); d.symlink('/etc/nginx/sites-available/bookshop', '/etc/nginx/sites-enabled/bookshop');
  d.plantDir('/var/log', { own: 'root:syslog', mode: 0o775 }); d.plantDir('/var/log/nginx', { own: 'www-data:adm', mode: 0o755 });
  const visits: string[] = []; for (let i = 60; i > 0; i--) { const t = t0 - DAY - i * 7 * MIN; visits.push(`198.51.100.${(i * 53) % 250 + 1} - - [${fmt.clf(t)}] "GET ${i % 3 ? '/' : `/book/${i % 8 + 1}`} HTTP/1.1" 200 ${700 + i} "-" "Mozilla/5.0"`); }
  d.plant('/var/log/nginx/access.log', visits.join('\n') + '\n', { mode: 0o640, own: 'www-data:adm', age: DAY, bulk: 2.2 * MB }); d.plant('/var/log/nginx/error.log', '', { mode: 0o640, own: 'www-data:adm', age: DAY });

  // ---- the shop program
  d.plantDir('/opt/shop', { own: 'shop:shop', mode: 0o755 }); d.plant('/opt/shop/config.env', CONFIG_ENV, { mode: 0o640, own: 'shop:shop', age: 90 * DAY }); d.plant('/opt/shop/server.js', '// The shop program. (The game doesn\'t show its code. The problem is never in here.)\n', { own: 'shop:shop', age: 90 * DAY }); d.plant('/opt/shop/node_modules/packages', '\x7fELF', { own: 'shop:shop', bulk: 182 * MB, age: 90 * DAY }); d.plantDir('/opt/shop/node_modules', { own: 'shop:shop' });
  d.plantDir('/opt/shop/content', { own: 'shop:shop', mode: 0o755 }); d.plant('/opt/shop/content/hours.txt', HOURS, { own: 'shop:shop', age: 60 * DAY });
  d.plant('/var/www/html/index.html', '<!-- The old website, from before the shop program. Nothing uses this any more. -->\n<h1>Quillfeather Books</h1>\n<p>Open every day, 9:00 to 18:00.</p>\n', { age: 900 * DAY });
  d.plantDir('/var/log/shop', { own: 'shop:adm', mode: 0o755 });
  d.plant('/var/log/shop/app.log', Array.from({ length: 40 }, (_, i) => `${new Date(t0 - DAY - (40 - i) * 9 * MIN).toISOString().slice(0, 19)}Z INFO  GET ${i % 4 ? '/' : `/book/${i % 8 + 1}`} 200\n`).join(''), { mode: 0o640, own: 'shop:adm', age: DAY, bulk: 6 * MB });

  // ---- the database
  const db = m.db = new Database('shopdb'); db.now = m.now;
  db.roles.set('postgres', { password: '', superuser: true, write: true }); db.roles.set('shop', { password: 'lantern-otter-41', superuser: false, write: true }); db.roles.set('backup', { password: 'paper-comet-77', superuser: false, write: false });
  db.tables.set('books', { cols: ['id', 'title', 'author', 'price', 'stock'], types: ['integer', 'text', 'text', 'numeric(8,2)', 'integer'], rows: BOOKS.map((b, i) => [i + 1, ...b]) });
  db.tables.set('customers', { cols: ['id', 'name', 'email'], types: ['integer', 'text', 'text'], rows: PEOPLE.map((p, i) => [i + 1, p, p.toLowerCase().replace(' ', '.') + '@example.com']) });
  db.tables.set('orders', { cols: ['id', 'customer_id', 'book_id', 'qty', 'total', 'status', 'placed_at'], types: ['integer', 'integer', 'integer', 'integer', 'numeric(8,2)', 'text', 'timestamp'],
    rows: Array.from({ length: 84 }, (_, i) => { const b = (i * 5) % 8, q = i % 7 === 0 ? 2 : 1, t = t0 - DAY - (84 - i) * 7 * HOUR; return [1001 + i, (i * 7) % 12 + 1, b + 1, q, Math.round(BOOKS[b][2] * q * 100) / 100, i > 78 ? 'paid' : 'shipped', `${fmt.ymd(t)} ${fmt.hms(t)}`]; }) });
  db.blocked = () => (!d.exists('/var/lib/postgresql/16/main/PG_VERSION') ? 'could not open file "global/pg_filenode.map": No such file or directory' : d.free() < 16384 ? 'could not extend file "base/16384/16397": No space left on device\nHINT:  Check free disk space.' : null);
  d.plantDir('/var/lib/postgresql/16/main', { own: 'postgres:postgres', mode: 0o700 }); d.plantDir('/var/lib/postgresql', { own: 'postgres:postgres' }); d.plant('/var/lib/postgresql/16/main/PG_VERSION', '16\n', { mode: 0o600, own: 'postgres:postgres' }); d.plant('/var/lib/postgresql/16/main/base/shopdb', '\x7fELF', { mode: 0o600, own: 'postgres:postgres', bulk: 420 * MB, age: HOUR });
  d.plant('/etc/postgresql/16/main/postgresql.conf', "data_directory = '/var/lib/postgresql/16/main'\nlisten_addresses = 'localhost'\nport = 5432\nmax_connections = 100\n", { own: 'postgres:postgres' });
  d.plantDir('/var/log/postgresql', { own: 'postgres:adm', mode: 0o755 }); d.plant('/var/log/postgresql/postgresql-16-main.log', `${fmt.ymd(m.boot)} ${fmt.hms(m.boot)} UTC [1080] LOG:  database system is ready to accept connections\n`, { mode: 0o640, own: 'postgres:adm', age: 23 * DAY });

  // ---- backups
  d.plantDir('/var/backups', { own: 'backup:backup', mode: 0o755 }); d.plantDir('/var/backups/shop', { own: 'backup:backup', mode: 0o750 });
  d.plant('/opt/scripts/backup.sh', `#!/bin/bash
# Nightly copy of the shop database. Started by /etc/cron.d/shop-backup
set -e -o pipefail
DEST=/var/backups/shop
FILE=$DEST/shopdb-$(date +%F).sql.gz
pg_dump -h localhost -U backup -w shopdb | gzip > $FILE
echo "$(date '+%F %T') backup ok: $FILE"
`, { mode: 0o755, age: 150 * DAY });
  d.plant('/etc/cron.d/shop-backup', '# minute hour day month weekday user command\n15 2 * * * backup /opt/scripts/backup.sh >> /var/log/shop-backup.log 2>&1\n', { age: 150 * DAY });
  d.plant('/var/backups/.pgpass', 'localhost:5432:shopdb:backup:paper-comet-77\n', { mode: 0o600, own: 'backup:backup', age: 150 * DAY });
  const dump = db.dump(), log: string[] = [];
  for (let i = 20; i >= 1; i--) { const t = night(t0, i); const f = `/var/backups/shop/shopdb-${fmt.ymd(t)}.sql.gz`; d.plant(f, GZ + dump, { own: 'backup:backup', age: t0 - t }); log.push(`${fmt.ymd(t)} 02:15:04 backup ok: ${f}\n`); }
  d.plant('/var/log/shop-backup.log', log.join(''), { own: 'backup:adm', mode: 0o644, age: t0 - night(t0, 1) });

  // ---- services
  const unit = (n: string, desc: string, exec: string, user: string) => d.plant(`/etc/systemd/system/${n}.service`, `[Unit]\nDescription=${desc}\nAfter=network.target\n\n[Service]\nUser=${user}\nExecStart=${exec}\nRestart=no\n\n[Install]\nWantedBy=multi-user.target\n`, { age: 150 * DAY });
  const svc: [Parameters<Machine['add']>[0], string][] = [
    [{ name: 'ssh', desc: 'OpenBSD Secure Shell server', user: 'root', cmd: 'sshd: /usr/sbin/sshd -D', rss: 7800, up: () => null, ports: () => [{ port: 22, addr: '0.0.0.0', name: 'ssh' }] }, '/usr/sbin/sshd -D'],
    [{ name: 'cron', desc: 'Regular background program processing daemon', user: 'root', cmd: '/usr/sbin/cron -f', rss: 2900, up: () => null }, '/usr/sbin/cron -f'],
    [{ name: 'postgresql', desc: 'PostgreSQL 16 database server', user: 'postgres', cmd: '/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main', rss: 31000, cpu: 0.4, children: [{ cmd: 'postgres: checkpointer', rss: 9000 }, { cmd: 'postgres: walwriter', rss: 7000 }],
      up: (m, s) => { if (!m.disk.exists('/var/lib/postgresql/16/main/PG_VERSION', m.cred('postgres'))) { m.log('postgresql', 'postgres', 'FATAL:  data directory "/var/lib/postgresql/16/main" is missing or can\'t be read', { bad: true }); return 'data'; } try { m.open(s, '/var/log/postgresql/postgresql-16-main.log', 0o640, 'postgres:adm'); } catch { /* it runs without its log */ } m.append(s, '/var/log/postgresql/postgresql-16-main.log', `${fmt.ymd(m.now())} ${fmt.hms(m.now())} UTC [${s.pid}] LOG:  database system is ready to accept connections`); return null; },
      ports: () => [{ port: 5432, addr: '127.0.0.1', name: 'postgresql' }] }, '/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main'],
    [{ name: 'shop', desc: 'Quillfeather shop program', user: 'shop', cmd: 'node /opt/shop/server.js', rss: 88000, cpu: 0.8, up: shopUp, tick: shopTick, ports: s => [{ port: s.mem.port, addr: '127.0.0.1', name: 'shop' }] }, '/usr/bin/node /opt/shop/server.js'],
    [{ name: 'nginx', desc: 'A high performance web server and a reverse proxy server', user: 'root', cmd: 'nginx: master process /usr/sbin/nginx', rss: 1900, children: [{ cmd: 'nginx: worker process', user: 'www-data', rss: 5600 }], up: nginxUp, reload: (m, s) => { const r = nginxConfig(m); if (r.error) { m.log('nginx', 'nginx', r.error, { bad: true }); return r.error; } s.mem.sites = r.sites; return null; }, tick: visitors, ports: s => [...new Set((s.mem.sites as Site[] ?? []).map(x => x.listen))].map(port => ({ port, addr: '0.0.0.0', name: 'nginx' })) }, '/usr/sbin/nginx -g "daemon off;"'],
  ];
  for (const [s, exec] of svc) { m.add(s); unit(s.name, s.desc, exec, s.user); }
  m.web = web;
  for (const s of m.services.keys()) m.start(s, { t: m.boot + 4000 });
  for (const l of m.journal) l.t = m.boot + 4000;
  for (let i = 12; i >= 1; i--) m.log('cron', 'CRON', '(backup) CMD (/opt/scripts/backup.sh >> /var/log/shop-backup.log 2>&1)', { t: night(t0, i) });
  return m;
}
/** 02:15 in the morning, `i` nights ago (1 = the latest one that has already happened). */
export function night(t: number, i: number): number { const d = new Date(t); d.setHours(2, 15, 4, 0); let x = d.getTime(); if (x > t) x -= DAY; return x - (i - 1) * DAY; }

function nginxUp(m: Machine, s: Service): string | null {
  const r = nginxConfig(m);
  if (r.error) { m.log('nginx', 'nginx', r.error, { bad: true }); m.log('nginx', 'nginx', 'nginx: configuration file /etc/nginx/nginx.conf test failed', { bad: true }); return 'config'; }
  s.mem.sites = r.sites;
  for (const f of ['access', 'error']) { try { m.open(s, `/var/log/nginx/${f}.log`, 0o640, 'www-data:adm'); } catch (e) { m.log('nginx', 'nginx', `nginx: [emerg] open() "/var/log/nginx/${f}.log" failed (${(e as Error).message})`, { bad: true }); return 'log'; } }
  return null;
}
function shopUp(m: Machine, s: Service): string | null {
  const die = (msg: string) => { m.log('shop', 'quill-shop', msg, { bad: true }); return msg; }; let text = '';
  try { text = m.disk.read('/opt/shop/config.env', m.cred('shop')); } catch (e) { return die(`Error: can't read /opt/shop/config.env: ${(e as Error).message}`); }
  const env: Record<string, string> = {}; for (const l of text.split('\n')) { const x = /^\s*(\w+)\s*=\s*(.*?)\s*$/.exec(l); if (x && !l.trim().startsWith('#')) env[x[1]] = x[2].replace(/^(["'])(.*)\1$/, '$2'); }
  const port = Number(env.PORT); if (!port || port > 65535) return die(`Error: PORT is not a valid number: "${env.PORT ?? ''}"`);
  if (port < 1024) return die(`Error: listen EACCES: permission denied 127.0.0.1:${port}`);
  s.mem = { env, port, debug: env.LOG_LEVEL === 'debug' };
  try { m.open(s, '/var/log/shop/app.log', 0o640, 'shop:adm'); } catch (e) { return die(`Error: can't open /var/log/shop/app.log: ${(e as Error).message}`); }
  m.log('shop', 'quill-shop', `listening on 127.0.0.1:${port} (log level: ${env.LOG_LEVEL ?? 'info'})`);
  return null;
}
/** In debug mode the shop writes down everything it does, very fast. */
function shopTick(m: Machine, s: Service, dt: number) {
  if (!s.mem.debug) return;
  const h = m.disk.held.get('shop:/var/log/shop/app.log'); if (!h) return;
  h.node.bulk += Math.min(m.disk.free(), Math.floor(dt * 45 * MB));
  m.append(s, '/var/log/shop/app.log', debugLine(m.now()));
}
export const debugLine = (t: number) => `${new Date(t).toISOString().slice(0, 19)}Z DEBUG query pool tick: ${JSON.stringify({ idle: 4, active: t % 3, cache: 'miss', rows: t % 97, trace: (t * 7919).toString(36) })}`;
function visitors(m: Machine, s: Service, dt: number) {
  s.mem.next = (s.mem.next ?? 3) - dt; if (s.mem.next > 0) return;
  s.mem.next = 5 + Math.random() * 9; const n = Math.floor(Math.random() * 10);
  if (n === 9) m.request({ host: DOMAIN, path: '/checkout', method: 'POST', form: { book: String(1 + Math.floor(Math.random() * 8)) }, agent: 'Mozilla/5.0' });
  else m.request({ host: DOMAIN, path: n < 5 ? '/' : `/book/${1 + Math.floor(Math.random() * 8)}`, agent: 'Mozilla/5.0' });
}
