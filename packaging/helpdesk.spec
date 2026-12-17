# Packages Helpdesk into one folder: npm run build, then pyinstaller packaging/helpdesk.spec
import os
import shutil
import subprocess
import sys

game = os.path.join(SPECPATH, "..", "dist", "helpdesk.html")
if not os.path.isfile(game):
    raise SystemExit("Build the game first: npm run build")

a = Analysis(
    ["start.py"],
    pathex=[SPECPATH + "/.."],
    hiddenimports=["helpdesk.selftest", "helpdesk.updater_ui", "PySide6.QtTest"],
    datas=[("../helpdesk/icon.png", "helpdesk"), (game, "helpdesk/game")],
    excludes=["tkinter", "matplotlib", "PIL", "pytest"],
)
# PySide6 brings all of Qt. Helpdesk only uses the window and the web view, so
# leave out the rest. The self-test checks nothing needed went missing.
import re

UNUSED = re.compile(
    r"Qt6?(3D|Charts|DataVisualization|Graphs|Labs|Location|Multimedia|Quick3D|QuickControls2|QuickDialogs2"
    r"|QuickParticles|QuickTimeline|QuickEffects|QuickVectorImage|Scxml|StateMachine|Sensors|SerialBus|SerialPort"
    r"|Bluetooth|Nfc|RemoteObjects|TextToSpeech|VirtualKeyboard|SpatialAudio|ShaderTools|Pdf|Designer|Help|UiTools"
    r"|HttpServer|WebSockets|WebView|Sql|QmlDesignSupport|QmlLocalStorage|QmlXmlListModel|QmlNetwork|Protobuf|Grpc)",
)


def wanted(entry):
    path = entry[0].replace("\\", "/")
    if "/Qt/qml/" in path or path.endswith((".qm",)):
        return False
    return not UNUSED.search(path.rsplit("/", 1)[-1])


a.binaries = [e for e in a.binaries if wanted(e)]
a.datas = [e for e in a.datas if wanted(e)]

exe = EXE(
    PYZ(a.pure),
    a.scripts,
    exclude_binaries=True,
    name="Helpdesk",
    console=False,
    icon=os.path.join(SPECPATH, "helpdesk.ico"),
)
COLLECT(exe, a.binaries, a.datas, name="Helpdesk")

# The licences go next to the program, where people can find them.
folder = os.path.join(DISTPATH, "Helpdesk")
shutil.copy(os.path.join(SPECPATH, "..", "LICENSE"), os.path.join(folder, "LICENSE.txt"))
subprocess.run(
    [sys.executable, os.path.join(SPECPATH, "notices.py"), os.path.join(folder, "THIRD-PARTY-LICENSES.txt")],
    check=True,
)
