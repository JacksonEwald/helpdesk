# Helpdesk

A game where you fix a small company's broken server.

A ticket comes in from someone who doesn't know what's wrong, only that something is. You open a terminal, look around, find the cause, fix it, and tell them what happened in plain words.

**It's early.** There's one company, a tutorial, and six tickets, from easy to medium.

## Why I'm making it

Most training teaches commands. I wanted something that teaches the job: vague tickets, clues in the logs, checking your own fix, and explaining it to someone who isn't technical.

## How it works

Behind the terminal is a small pretend Linux server with files, permissions, users, services, logs, a web server and a database, all connected. Stop the database and the website breaks, the log says why, and the client complains.

- **Any fix that really works counts.** The game checks the server, not which commands you typed. Half-fixes get caught.
- **The commands work like the real ones.** The common ones are tested against real Linux, so what you learn carries over.
- **If the game doesn't have something, it says so.** It never pretends.
- **It's safe.** No real command ever runs, and it never touches your files or the network. You can even try `rm -rf`.

Never used a terminal? A tutorial walks you through your first ticket step by step, and there's a handbook for when you're on your own. There's also a relaxed mode with no clock.

It's a normal Windows program with its own window. It doesn't need the internet.

## Install

1. Download the **setup.exe** file from the [newest release](https://github.com/JacksonEwald/helpdesk/releases/latest).
2. Run it. You don't need an administrator password.
3. If Windows says it protected your PC, click **More info**, then **Run anyway**. It says that because Helpdesk isn't signed, which costs money every year.

You need 64-bit Windows 10 or 11. On Linux, run it from the code (below).

Your points are saved on your computer. A ticket you're in the middle of isn't, so finish it before you quit.

**Help → Check for updates** looks for a newer version. That's the only time Helpdesk goes online.

## Stuck?

Each ticket has three hints. If you're still stuck, **Help → Answers** shows what was wrong and how to fix it. Seeing the answer to the ticket you're working on ends it with no points, and you can play it again later.

`src/tickets/` and `tests/` have every answer in them too, so don't read those if you want to play.

## Working on it

| Where | What |
|---|---|
| `src/sim/` | The pretend server. It knows nothing about the screen, so it can be tested on its own |
| `src/tickets/` | The company, and what breaks in each ticket |
| `src/ui/`, `src/main.ts` | The desktop, the windows and the terminal |
| `helpdesk/` | The program window and menus around the game (Python and Qt) |
| `packaging/`, `.github/` | The Windows installer, built and checked by GitHub |
| `docs/how-it-works.md` | How the server works, and how to add a ticket |

To run it from the code you need [Node](https://nodejs.org) 24 or newer and Python 3.12:

```
npm install
npm run build
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python -m helpdesk
```

```
npm run dev       work on the game with live reload (in a web browser, for development only)
npm test          the server, the commands against real bash, and every ticket (Linux)
python -m helpdesk --selftest check-output    play a little of the real program with a real keyboard
```

When I push a version tag such as `v0.1.0`, GitHub builds the installer, installs it, plays it, updates over it and removes it, and only then publishes it.

## Licence

[MIT](LICENSE). The company and the people in it are made up.
