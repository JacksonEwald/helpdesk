"""The Helpdesk window: the game inside, the menus around it.

The game itself is one page, built from src/ by `npm run build`. This window shows
it, keeps your progress, and makes sure it never reaches the internet.
"""

import os
import sys
from pathlib import Path

from PySide6.QtCore import QStandardPaths, Qt, QUrl
from PySide6.QtGui import QAction, QIcon, QKeySequence
from PySide6.QtWebEngineCore import (
    QWebEnginePage,
    QWebEngineProfile,
    QWebEngineSettings,
    QWebEngineUrlRequestInterceptor,
)
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication, QMainWindow, QMenu, QMessageBox

from helpdesk import __version__

HERE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
ALLOWED = {"file", "data", "blob"}


def game_file() -> Path:
    """The packaged game, or the one `npm run build` made."""
    for path in (HERE / "helpdesk" / "game" / "helpdesk.html", HERE / "dist" / "helpdesk.html"):
        if path.is_file():
            return path
    raise SystemExit("The game isn't built yet. Run: npm install && npm run build")


class NoInternet(QWebEngineUrlRequestInterceptor):
    """Everything the game needs is inside it. Anything else is stopped."""

    def __init__(self):
        super().__init__()
        self.stopped = []

    def interceptRequest(self, info):
        url = info.requestUrl()
        if url.scheme() not in ALLOWED:
            self.stopped.append(url.toString())
            info.block(True)


class Page(QWebEnginePage):
    def acceptNavigationRequest(self, url, kind, main_frame):
        # The page never goes anywhere else. Its links all stay inside the game.
        return url.scheme() in ALLOWED

    def createWindow(self, kind):
        return None

    def javaScriptConsoleMessage(self, level, message, line, source):
        if level == QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            self.errors.append(f"{message} (line {line})")
            print("game:", message, file=sys.stderr)


def make_profile(app, interceptor) -> QWebEngineProfile:
    """Progress is kept in this computer's normal place for program data."""
    folder = Path(QStandardPaths.writableLocation(QStandardPaths.StandardLocation.AppDataLocation))
    profile = QWebEngineProfile("helpdesk", app)
    profile.setPersistentStoragePath(str(folder / "game"))
    profile.setCachePath(str(folder / "cache"))
    profile.setHttpCacheType(QWebEngineProfile.HttpCacheType.NoCache)
    profile.setPersistentCookiesPolicy(QWebEngineProfile.PersistentCookiesPolicy.NoPersistentCookies)
    profile.setSpellCheckEnabled(False)
    profile.setUrlRequestInterceptor(interceptor)
    s = profile.settings()
    s.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls, False)
    s.setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessFileUrls, False)
    s.setAttribute(QWebEngineSettings.WebAttribute.LocalStorageEnabled, True)
    s.setAttribute(QWebEngineSettings.WebAttribute.PluginsEnabled, False)
    s.setAttribute(QWebEngineSettings.WebAttribute.PdfViewerEnabled, False)
    s.setAttribute(QWebEngineSettings.WebAttribute.FocusOnNavigationEnabled, True)
    return profile


class Window(QMainWindow):
    def __init__(self, profile):
        super().__init__()
        self.setWindowTitle("Helpdesk")
        self.setWindowIcon(QIcon(str(HERE / "helpdesk" / "icon.png")))
        self.resize(1400, 880)
        self.view = QWebEngineView(self)
        self.page = Page(profile, self.view)
        self.page.errors = []
        self.view.setPage(self.page)
        self.view.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.view.customContextMenuRequested.connect(self._context_menu)
        self.setCentralWidget(self.view)
        self._may_close = False
        self._after_close = None
        self.updater = None
        self._menus()
        self.view.load(QUrl.fromLocalFile(str(game_file())))

    def game(self, script, then=None) -> None:
        """Ask the game to do something. Does nothing if the game isn't ready yet."""
        code = f"window.helpdesk ? ({script}) : null"
        if then is None:
            self.page.runJavaScript(code)
        else:
            self.page.runJavaScript(code, 0, then)

    def _menus(self) -> None:
        def add(menu, text, run, keys=None, checkable=False):
            action = QAction(text, self)
            if keys:
                action.setShortcut(QKeySequence(keys))
                # The terminal needs Ctrl+C and friends, so shortcuts only work when nothing else wants them.
                action.setShortcutContext(Qt.ShortcutContext.WindowShortcut)
            action.setCheckable(checkable)
            action.triggered.connect(run)
            menu.addAction(action)
            return action

        bar = self.menuBar()
        game = bar.addMenu("&Game")
        add(game, "Tickets", lambda: self.game("helpdesk.open('tickets')"))
        add(game, "New terminal", lambda: self.game("helpdesk.open('terminal')"))
        game.addSeparator()
        add(game, "Quit", self.close, "Ctrl+Q")

        view = bar.addMenu("&View")
        self.big = add(view, "Bigger text", lambda on: self.game(f"helpdesk.big({str(on).lower()})"), checkable=True)
        self.relaxed = add(view, "Relaxed mode (no clock)", lambda on: self.game(f"helpdesk.relaxed({str(on).lower()})"), checkable=True)
        view.aboutToShow.connect(self._sync_view)
        view.addSeparator()
        add(view, "Full screen", self._full_screen, "F11")

        help_ = bar.addMenu("&Help")
        add(help_, "Tutorial", lambda: self.game("helpdesk.open('tutorial')"))
        add(help_, "Handbook", lambda: self.game("helpdesk.open('handbook')"), "F1")
        add(help_, "Answers...", lambda: self.game("helpdesk.open('answers')"))
        help_.addSeparator()
        add(help_, "Check for updates...", self._check_updates)
        add(help_, "About Helpdesk", self._about)

    def _sync_view(self) -> None:
        def got(state):
            if isinstance(state, dict):
                self.big.setChecked(bool(state.get("big")))
                self.relaxed.setChecked(bool(state.get("relaxed")))
        self.game("helpdesk.settings()", got)

    def _full_screen(self) -> None:
        self.showNormal() if self.isFullScreen() else self.showFullScreen()

    def _context_menu(self, at) -> None:
        menu = QMenu(self)
        for text, action in (("Copy", QWebEnginePage.WebAction.Copy), ("Paste", QWebEnginePage.WebAction.Paste),
                             ("Select all", QWebEnginePage.WebAction.SelectAll)):
            item = self.page.action(action)
            item.setText(text)
            menu.addAction(item)
        menu.exec(self.view.mapToGlobal(at))

    def _check_updates(self) -> None:
        if self.updater is None:
            from helpdesk.updater_ui import Updater
            self.updater = Updater(self)
        self.updater.check()

    def _about(self) -> None:
        QMessageBox.about(
            self,
            "About Helpdesk",
            f"<h3>Helpdesk {__version__}</h3>"
            "<p>A game where you fix a small company's broken server.</p>"
            "<p>The server is pretend. Nothing in the game touches your computer, and it never "
            "goes online. Only <b>Check for updates</b> does, when you click it.</p>"
            "<p>By Jackson Ewald, under the MIT licence. The licences of the free software inside "
            "Helpdesk are in THIRD-PARTY-LICENSES.txt, next to the program.</p>"
            '<p><a href="https://github.com/JacksonEwald/helpdesk">github.com/JacksonEwald/helpdesk</a></p>',
        )

    def quit_then(self, after) -> None:
        """Close, then run `after`. Used by the updater."""
        self._after_close = after
        self.close()

    def closeEvent(self, event) -> None:
        if self._may_close:
            if self.updater is not None:
                self.updater.stop()
            event.accept()
            if self._after_close:
                self._after_close()
            return
        event.ignore()

        def answer(busy):
            if busy and QMessageBox.question(
                self, "Helpdesk",
                "You're in the middle of a ticket, and it isn't saved. Quit anyway?",
            ) != QMessageBox.StandardButton.Yes:
                self._after_close = None
                return
            self._may_close = True
            self.close()

        if self.page.url().isEmpty():
            answer(False)
        else:
            self.page.runJavaScript("!!(window.helpdesk && helpdesk.busy())", 0, answer)


def main() -> int:
    testing = "--selftest" in sys.argv
    if sys.platform == "win32":
        # So Windows shows Helpdesk's own icon on the taskbar, not Python's.
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("JacksonEwald.Helpdesk")
    QApplication.setAttribute(Qt.ApplicationAttribute.AA_ShareOpenGLContexts)
    app = QApplication(sys.argv)
    app.setApplicationName("Helpdesk")
    app.setOrganizationName("Helpdesk")
    app.setApplicationVersion(__version__)
    interceptor = NoInternet()
    profile = make_profile(app, interceptor)
    window = Window(profile)
    window.interceptor = interceptor
    window.show()
    if testing:
        from helpdesk.selftest import run
        return run(app, window, sys.argv[sys.argv.index("--selftest") + 1])
    code = app.exec()
    # The page has to go before its profile does.
    window.view.setPage(None)
    window.page.deleteLater()
    return code
