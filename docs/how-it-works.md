# How Helpdesk works

## The pretend server

Everything in `src/sim/` is plain TypeScript with no screen attached.

| File | What it does |
|---|---|
| `fs.ts` | The disk: files, folders, links, owners, permissions and free space. A deleted file keeps its space until the program using it lets go |
| `machine.ts` | Users, services, running programs, the system log, and which ports are open |
| `shell.ts` | Reads a command line like bash: quotes, variables, pipes, redirects, `&&` and `\|\|`, and simple scripts |
| `commands.ts` | Every command |
| `nginx.ts` | Reads nginx settings, with the same error messages as nginx |
| `db.ts` | A small database with enough SQL to look around and fix things |

A web request goes through the whole chain every time: is anything listening, which site matches, is the shop program up, can it sign in to the database, can the database save? So breaking any part has the right effect without special rules.

**Programs remember the settings they started with.** Changing a file does nothing until you restart or reload, like on a real server.

## Rules for the commands

1. If the game has an option, its output matches the real tool. `tests/real.test.ts` runs the same lines in real bash and compares.
2. If it doesn't have something, it says so plainly. It never ignores an option or makes up a result.
3. No command touches the real computer.

## The program around it

The game is built into one page, `dist/helpdesk.html`. The program in `helpdesk/` shows that page in a Qt window, the way Datum is packaged:

- **No internet.** The page is only allowed to load itself. Anything else is refused, and `NoInternet` stops whatever gets past that. Only **Check for updates** goes online, from Python, when you click it.
- **Progress** is kept in the computer's normal place for program data, so it survives updates.
- **The menus** (Game, View, Help) call into the game through `window.helpdesk` in `src/main.ts`.
- **`--selftest`** plays a little of the real program with a real keyboard. GitHub runs it on the packaged program and on the installed one.

## Adding a ticket

A ticket is a change to a healthy server, not a list of steps. Add one in `src/tickets/index.ts` with:

- **body** and **ask**: what the client says. Symptoms and guesses, never the cause.
- **break**: change the server, and leave the clues a real mistake would leave (dates, logs, notes).
- **check**: does it really work now? Say what the client would notice, never what's wrong.
- **hints**: three, from a nudge to nearly the answer.
- **causes** and **answer**: shown at the end.

Then test it in `tests/tickets.test.ts`: it starts broken, every half-fix is refused, and every real fix is accepted, including the ones you didn't plan for.

**Security tickets are planted evidence to investigate.** Nothing in the game teaches breaking in.
