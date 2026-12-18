// The in-game handbook. Teaches how to look, never what's wrong with a ticket.
export type Block = string | { code: string; note?: string } | { list: string[] };
export const pages: { title: string; blocks: Block[] }[] = [
  { title: 'Your first ticket', blocks: [
    'You look after a small company\'s server. When something breaks, they write to you. They tell you what they see, which isn\'t always what\'s wrong.',
    { list: ['Take a ticket and read it twice.', 'See the problem yourself: open the client\'s website in the Browser.', 'Open a Terminal and look around. Looking can\'t break anything.', 'Work out the cause before you change something.', 'Fix it, check it yourself, then tell the client.', 'Write them a short report in plain words.'] },
    'There\'s more than one way to fix most tickets. The game checks whether the server really works, not which commands you typed.',
    'If you get in a mess, "Start this ticket over" gives you a fresh copy of the server.',
  ] },
  { title: 'Using the terminal', blocks: [
    'You type a command, press Enter, and read what comes back. The part before the $ says who you are, which server you\'re on, and which folder you\'re in. ~ means your home folder.',
    { code: 'ls', note: 'what\'s in this folder' }, { code: 'cd /var/log', note: 'go to a folder' }, { code: 'cat README.txt', note: 'read a file' }, { code: 'man ls', note: 'examples for a command' }, { code: 'help', note: 'every command in the game' },
    { list: ['Tab finishes names for you. Use it all the time.', 'Up arrow brings back what you typed before.', 'Ctrl+C stops something that keeps running.', 'You can open more than one terminal.'] },
    'The game\'s terminal is a pretend one with the commands you need most. They work like the real ones, so what you learn here works on a real server.',
  ] },
  { title: 'sudo: being the administrator', blocks: [
    'Most system files belong to root, the administrator. If you see "Permission denied", put sudo in front of the command.',
    { code: 'sudo cat /etc/shadow' }, { code: 'sudo -u postgres psql', note: 'run something as another user, not as root' },
    'sudo does what you say without asking if you\'re sure. Read the line again before you press Enter, especially with rm.',
    'One trap: in "sudo echo hi > file", the > is done by you, not by root. Use sudo nano, or echo hi | sudo tee file.',
  ] },
  { title: 'Is it running?', blocks: [
    'Programs that run in the background are called services. A website usually needs several, and each one leans on the next.',
    { code: 'systemctl --failed', note: 'anything that has fallen over' }, { code: 'systemctl status nginx', note: 'one service, with its last few log lines' }, { code: 'sudo systemctl restart nginx', note: 'stop it and start it' }, { code: 'sudo systemctl enable nginx', note: 'start it by itself whenever the server starts' },
    'If a service won\'t start, the reason is nearly always written in its log. Starting it again and again doesn\'t help until you\'ve read it.',
    'A program reads its settings when it starts. If you change them, restart it, or reload it if it can do that.',
    'Running now and starting by itself are different things. systemctl status shows both: Active is now, and the Loaded line says enabled or disabled. sudo reboot restarts the whole server, so you can check everything really comes back.',
  ] },
  { title: 'Reading logs', blocks: [
    'Logs are where programs write down what happened. Start from the time the client noticed, and look for the first thing that went wrong. Later errors are often just echoes of it.',
    { code: 'journalctl -u shop -n 30', note: 'the last 30 lines from one service' }, { code: 'journalctl -p err --since today', note: 'today\'s errors from everything' }, { code: 'tail -f /var/log/nginx/access.log', note: 'watch visitors arrive' }, { code: 'grep -i error FILE', note: 'only the lines that say error' },
    'Do the broken thing yourself, then look at the log straight away. The newest line is yours.',
  ] },
  { title: 'Changing files', blocks: [
    'Keep a copy before you change something. Then you can always go back.',
    { code: 'sudo cp site.conf site.conf.bak' }, { code: 'sudo nano site.conf', note: 'Ctrl+O saves, Ctrl+X leaves' },
    'To find out what changed lately, ask for files by age:', { code: 'sudo find /etc /opt -type f -mtime -7', note: 'changed in the last 7 days' }, { code: 'ls -lt', note: 'this folder, newest first' },
  ] },
  { title: 'Who may read this?', blocks: [
    'ls -l shows who owns a file and what they may do with it:', { code: '-rw-r----- 1 shop adm 218 Dec 17 config.env' },
    { list: ['rw-  the owner (shop) may read and write', 'r--  the group (adm) may only read', '---  everyone else gets nothing', 'x means "may run it", or for a folder, "may go in"'] },
    { code: 'sudo chown shop:shop FILE', note: 'change the owner and group' }, { code: 'sudo chmod 640 FILE', note: '6 is read and write, 4 is read, 0 is nothing' },
    'Some programs refuse a password file that others can read. They want 600.',
  ] },
  { title: 'Space on the disk', blocks: [
    'A full disk causes strange trouble: things open but can\'t save, and logs stop in the middle.',
    { code: 'df -h', note: 'how full it is' }, { code: 'sudo du -h -d 1 / | sort -h', note: 'which folder is biggest. Go into it and ask again' }, { code: 'sudo find / -size +500M', note: 'single large files' }, { code: 'sudo truncate -s 0 big.log', note: 'empty a log, but keep the file' },
    'If you delete a file that a program has open, the space doesn\'t come back until that program lets go of it. sudo lsof +L1 lists those.',
    'Then ask why it filled up, or you\'ll be back next week.',
  ] },
  { title: 'Websites', blocks: [
    'A visitor\'s request goes through a chain: the web server (nginx) at the front, then the shop program, then the database.',
    { list: ["Can't connect: nothing is answering at the front.", '502: the front is fine, but the program behind it isn\'t answering.', '500: the program answered, but something went wrong inside it.', '404: no such page.'] },
    { code: 'curl -I http://localhost', note: 'ask the front, from the server itself' }, { code: 'curl http://localhost:3000/health', note: 'skip the front and ask the program' }, { code: 'sudo ss -ltnp', note: 'which program listens on which port' }, { code: 'sudo nginx -t', note: 'check nginx\'s settings before you restart it' },
  ] },
  { title: 'The database', blocks: [
    { code: 'sudo -u postgres psql -d shopdb', note: 'open it. \\q leaves' }, { code: '\\dt', note: 'the tables' }, { code: 'SELECT * FROM orders ORDER BY id DESC LIMIT 5;', note: 'the newest orders. Don\'t forget the ;' },
    'SELECT only looks. UPDATE and DELETE change things for good, so run a SELECT with the same WHERE first and check it finds what you meant.',
    'Each program signs in with its own user and password. If a password changes, every program that uses it has to be told.',
  ] },
  { title: 'Jobs that run at night', blocks: [
    'cron runs jobs on a schedule. Jobs for the whole server are in /etc/cron.d, one line each:', { code: '15 2 * * * backup /opt/scripts/backup.sh >> /var/log/shop-backup.log 2>&1' },
    'That means: at 02:15 every day, as the user backup, run this script, and add what it says to that log.',
    'To test a job, run it the way cron would, as the same user:', { code: 'sudo -u backup /opt/scripts/backup.sh' },
    'And look inside what it made. A file being there doesn\'t mean it\'s any good.', { code: 'sudo zcat FILE.sql.gz | head -n 40' },
  ] },
  { title: 'Writing to the client', blocks: [
    'They don\'t want the commands. They want to know four things:', { list: ['Is it working again?', 'What happened, in words they\'d use themselves?', 'Did we lose anything?', 'Will it happen again?'] },
    'Don\'t blame a person. Say what happened and what you\'ll change. And if something was lost, say so plainly.',
  ] },
];
