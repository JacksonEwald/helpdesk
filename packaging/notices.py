"""Writes the licences of everything packed into Helpdesk to one text file.

    python packaging/notices.py <output file>
"""

import importlib.metadata as metadata
import re
import sys
from pathlib import Path

from packaging.requirements import Requirement

HERE = Path(__file__).parent
START = ["PySide6-Essentials", "PySide6-Addons", "PySide6-WebEngine"]

INTRO = """\
THIRD-PARTY SOFTWARE IN HELPDESK

Helpdesk itself is under the MIT licence (see LICENSE.txt). It includes the free
software below, which belongs to its own authors.

Qt and PySide6 (the window, the menus, and the view the game is shown in)
    Copyright The Qt Company Ltd. and other contributors.
    Used under the GNU Lesser General Public License, version 3.
    Source: https://download.qt.io/official_releases/

Qt WebEngine is built on Chromium, which contains many smaller libraries under
their own free licences (mostly BSD, MIT, Apache 2.0 and LGPL). The full list
is here: https://doc.qt.io/qt-6/qtwebengine-licensing.html
Chromium's source: https://chromium.googlesource.com/chromium/src

Qt and Qt WebEngine are separate library files in Helpdesk's _internal folder.
You may replace them with your own compatible versions.

Python is under the PSF licence: https://docs.python.org/3/license.html
PyInstaller's starter program is under the GPL with an exception that allows
its use in any program: https://pyinstaller.org/en/stable/license.html
"""


def packages() -> dict:
    found = {}

    def add(name):
        dist = metadata.distribution(name)
        if dist.metadata["Name"] in found:
            return
        found[dist.metadata["Name"]] = dist
        for text in dist.requires or []:
            need = Requirement(text)
            if need.marker is None or need.marker.evaluate({"extra": ""}):
                add(need.name)

    for name in START:
        add(name)
    return found


def texts(dist) -> list[str]:
    names = re.compile(r"(^|/)(licen[cs]e|copying|notice)[^/]*$|/licenses/", re.I)
    files = [f for f in dist.files or [] if names.search(f.as_posix())]
    files = [f for f in files if f.suffix not in (".py", ".pyc")]
    return [f.locate().read_text(encoding="utf-8", errors="replace") for f in files]


def main(target) -> None:
    line = "=" * 78
    parts = [INTRO]
    for name, dist in sorted(packages().items(), key=lambda p: p[0].lower()):
        body = "\n\n".join(t.strip() for t in texts(dist))
        if not body:
            # These are described in the introduction instead.
            if not name.lower().startswith(("pyside6", "shiboken6")):
                raise SystemExit(f"No licence text found for {name}")
            continue
        parts.append(f"{line}\n{name} {dist.version}\n{line}\n\n{body}\n")
    for path in sorted((HERE / "licenses").glob("*.txt")):
        parts.append(f"{line}\n{path.stem}\n{line}\n\n{path.read_text(encoding='utf-8')}")
    Path(target).write_text("\n\n".join(parts), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])
