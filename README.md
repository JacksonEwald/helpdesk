# Helpdesk

A game where you fix a small company's broken server.

A ticket comes in from someone who doesn't know what's wrong, only that something is. You open a terminal, look around, find the cause, fix it, and tell them what happened in plain words.

**It's early.** Version 0.1.0 is the first playable one: one company and three tickets, from easy to medium.

## Why I'm making it

Most training teaches commands. I wanted something that teaches the job: vague tickets, clues in the logs, checking your own fix, and explaining it to someone who isn't technical.

## How it works

Behind the terminal is a small pretend Linux server with files, permissions, users, services, logs, a web server and a database, all connected. Stop the database and the website breaks, the log says why, and the client complains.

- **Any fix that really works counts.** The game checks the server, not which commands you typed. Half-fixes get caught.
- **The commands work like the real ones.** The common ones are tested against real Linux, so what you learn carries over.
- **If the game doesn't have something, it says so.** It never pretends.
- **It's safe.** No real command ever runs, and it never touches your files or the network. You can even try `rm -rf`.

There's a handbook inside for people who have never used a terminal, and a relaxed mode with no clock.

## Playing it

You need a computer with a keyboard and a modern browser. For now you build it yourself, with [Node](https://nodejs.org) 24 or newer:

```
npm install
npm run build
```

Then open `dist/helpdesk.html`. It's one file and it works offline. A ready-made download comes with the first release.

Your points are saved in your browser. A ticket you're in the middle of isn't, so finish it before you close the page.

## Spoilers

`src/tickets/` and `tests/` have every answer in them. If you want to play, don't read those.

## Working on it

| Where | What |
|---|---|
| `src/sim/` | The pretend server. It knows nothing about the screen, so it can be tested without a browser |
| `src/tickets/` | The company, and what breaks in each ticket |
| `src/ui/`, `src/main.ts` | The desktop, the windows and the terminal |
| `docs/how-it-works.md` | How the server works, and how to add a ticket |

```
npm run dev       play it while you change it
npm test          the server, the commands against real bash, and every ticket (Linux)
npm run smoke     play the first ticket in a real browser (build first)
```

## Licence

[MIT](LICENSE). The company and the people in it are made up.
