"""Draws Helpdesk's icon: a terminal prompt. Run it to remake the files (needs Pillow)."""

from pathlib import Path

from PIL import Image, ImageDraw

S = 1024
image = Image.new("RGBA", (S, S), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((0, 0, S - 1, S - 1), 220, fill="#182430")
amber, width = "#f2b33d", 96
draw.line([(250, 330), (470, 512), (250, 694)], fill=amber, width=width, joint="curve")
for x, y in ((250, 330), (470, 512), (250, 694)):
    draw.ellipse((x - width / 2, y - width / 2, x + width / 2, y + width / 2), fill=amber)
draw.rounded_rectangle((540, 650, 800, 650 + width), width // 2, fill=amber)

here = Path(__file__).parent
image.resize((256, 256), Image.LANCZOS).save(here.parent / "helpdesk" / "icon.png")
image.save(here / "helpdesk.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
