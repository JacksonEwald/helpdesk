"""Plays a little of the real program with a real keyboard: `python -m helpdesk --selftest <folder>`.

Writes report.txt and a screenshot to the folder, and returns 1 if anything failed.
The packaged Windows program runs this too, before anything is published.
"""

import json
import traceback
from pathlib import Path

from PySide6.QtCore import QElapsedTimer, Qt
from PySide6.QtTest import QTest

from helpdesk import __version__


def run(app, window, folder) -> int:
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    lines, failed = [], False

    def check(name, ok):
        nonlocal failed
        lines.append(f"{'PASS' if ok else 'FAIL'}  {name}")
        print(lines[-1], flush=True)
        failed |= not ok

    def wait(test, seconds=20):
        clock = QElapsedTimer()
        clock.start()
        while clock.elapsed() < seconds * 1000:
            app.processEvents()
            if test():
                return True
            QTest.qWait(50)
        return False

    def js(code, seconds=20):
        box = []
        window.page.runJavaScript(f"(() => {{ try {{ return JSON.stringify({code}); }} catch (e) {{ return JSON.stringify('error: ' + e); }} }})()", 0, box.append)
        if not wait(lambda: box, seconds):
            raise TimeoutError(code)
        return json.loads(box[0]) if box[0] else None

    def text(selector):
        return js(f"document.querySelector({json.dumps(selector)})?.innerText ?? ''")

    def type_line(line):
        js("document.querySelector('.app-terminal.front .term-in').focus()")
        QTest.keyClicks(window.view.focusProxy(), line)
        QTest.keyClick(window.view.focusProxy(), Qt.Key.Key_Return)
        QTest.qWait(300)

    def menu(*path):
        actions = window.menuBar().actions()
        for name in path:
            action = next(a for a in actions if a.text().replace("&", "") == name)
            actions = action.menu().actions() if action.menu() else []
        action.trigger()
        QTest.qWait(200)

    try:
        check("the game loads", wait(lambda: js("!!window.helpdesk"), 60))
        check(f"it is version {__version__}", js("helpdesk.version") == __version__)
        check("the welcome shows the first time", js("!!document.querySelector('dialog.hello')") or js("localStorage.length > 0"))
        check("the welcome offers the tutorial", js("!!document.querySelector('dialog.hello')") is False or "tutorial" in text("dialog.hello").lower())
        menu("Help", "Tutorial")
        check("Help > Tutorial starts Mara's tutorial", wait(lambda: "Mara" in text(".coach")))

        def coach_says(words):
            return wait(lambda: words in text(".coach"), 10)

        def click(selector, label):
            js(f"[...document.querySelectorAll({json.dumps(selector)})].find(b => b.textContent.includes({json.dumps(label)})).click()")
            QTest.qWait(200)

        click(".coach button", "I've read it")
        click(".coach button", "Got it")
        for line, next_words in (("ls", "README.txt"), ("cat README.txt", "systemctl status shop"), ("systemctl status shop", "journalctl -u shop"),
                                 ("journalctl -u shop", "sudo systemctl start shop"), ("sudo systemctl start shop", "Reload the website")):
            type_line(line)
            check(f"the tutorial moves on after: {line}", coach_says(next_words))
        js("document.querySelector('.app-browser button[aria-label=Reload]').click()")
        check("reloading the website moves it on", coach_says("tell Odette"))
        click(".dock button", "Messages")
        click(".app-messages .asks button", "It's fixed")
        check("telling Odette moves it on", coach_says("close the ticket"))
        check("the report opens", wait(lambda: js("!!document.querySelector('.causes input')"), 10))
        js("document.querySelectorAll('.causes input')[1].click()")
        js("(() => { const t = document.querySelector('.app-report .notes'); t.value = 'Hi Odette, it works again. The shop program was stopped this morning and not started again. I started it. Nothing was lost.'; t.dispatchEvent(new Event('input')); })()")
        click(".app-report button", "Close the ticket")
        check("closing the ticket finishes the tutorial", coach_says("Good luck"))
        click(".coach button", "Finish")
        check("Finish closes Mara's panel", not js("!!document.querySelector('.coach')"))
        check("the tutorial gives no points", "QB-100" not in (js("localStorage.getItem('helpdesk.save.1')") or ""))

        menu("Game", "Tickets")
        check("there are six tickets", js("document.querySelectorAll('.app-tickets .side .row').length") == 6)

        js("helpdesk.take('QB-101')")
        check("a terminal opens", wait(lambda: js("!!document.querySelector('.app-terminal .term-in')")))
        type_line("systemctl status nginx")
        check("typing a command works", "failed" in text(".app-terminal.front .term"))
        type_line("ls /etc/ngi")
        check("the browser can't reach the broken shop", "Can't connect" in text(".app-browser"))
        check("the game knows a ticket is open", js("helpdesk.busy()") is True)

        menu("Help", "Answers...")
        check("Help > Answers opens", wait(lambda: js("!!document.querySelector('.app-answers')")))
        js("[...document.querySelectorAll('.app-answers .side .row')].find(r => r.textContent.includes('QB-101')).click()")
        check("it warns before showing an answer", wait(lambda: js("!!document.querySelector('dialog.ask[open]')")))
        js("[...document.querySelectorAll('dialog.ask button')].find(b => b.textContent === 'Show the answer').click()")
        check("the answer shows", wait(lambda: "What happened" in text(".app-answers")))
        check("looking ends that ticket with no points", js("helpdesk.busy()") is False)

        menu("View", "Bigger text")
        check("View > Bigger text works", js("document.body.classList.contains('big')"))
        menu("View", "Bigger text")
        check("progress is saved", js("!!localStorage.getItem('helpdesk.save.1')"))
        check("progress is kept on disk", not window.page.profile().isOffTheRecord())
        menu("Help", "Handbook")
        check("the handbook opens", wait(lambda: js("!!document.querySelector('.app-handbook')")))

        js("fetch('https://example.com/').then(() => window.__net = 'reached', () => window.__net = 'stopped')")
        inside = """(() => { const d = document.querySelector('.desk').getBoundingClientRect();
            return [...document.querySelectorAll('.win:not(.gone)')].every(w => { const r = w.getBoundingClientRect();
            return r.left >= d.left - 1 && r.top >= d.top - 1 && r.right <= d.right + 1 && r.bottom <= d.bottom + 1; }); })()"""
        big = window.size()
        sizes = js("[...document.querySelectorAll('.win')].map(w => w.offsetWidth)")
        window.resize(760, 520)
        check("windows fit inside when Helpdesk gets small", wait(lambda: js(inside), 5))
        window.resize(big)
        check("they grow back when it gets big again", wait(lambda: js("[...document.querySelectorAll('.win')].map(w => w.offsetWidth)") == sizes, 5))
        # The web view refuses these itself. NoInternet would stop anything that got past it.
        stopped = wait(lambda: js("window.__net ?? null") == "stopped")
        js("(() => { const i = new Image(); i.onerror = () => window.__img = 'stopped'; i.onload = () => window.__img = 'reached'; i.src = 'https://example.com/favicon.ico'; return 1; })()")
        check("the game can't reach the internet", stopped and wait(lambda: js("window.__img ?? null") == "stopped", 10))
        check("no errors in the game: " + "; ".join(window.page.errors), not window.page.errors)
        window.grab().save(str(folder / "helpdesk.png"))
    except Exception:
        check("no crash:\n" + traceback.format_exc(), False)

    (folder / "report.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    window._may_close = True
    window.close()
    window.view.setPage(None)
    window.page.deleteLater()
    app.processEvents()
    return 1 if failed else 0
