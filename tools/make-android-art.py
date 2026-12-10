# Resizes assets/*.png into Android launcher icons and splash screens (needs Pillow).
from PIL import Image, ImageDraw
import os
A = "assets"; R = "assets/android/res"
dens = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
sq = Image.open(f"{A}/square.png").convert("RGBA")
rd = Image.open(f"{A}/round.png").convert("RGBA")
fg = Image.open(f"{A}/foreground.png").convert("RGBA")
def rounded(img, r):
    m = Image.new("L", img.size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], r, fill=255)
    out = Image.new("RGBA", img.size, (0, 0, 0, 0)); out.paste(img, (0, 0), m); return out
sqr = rounded(sq, 180)
for d, f in dens.items():
    os.makedirs(f"{R}/mipmap-{d}", exist_ok=True)
    s = int(48 * f)
    sqr.resize((s, s), Image.LANCZOS).save(f"{R}/mipmap-{d}/ic_launcher.png")
    rd.resize((s, s), Image.LANCZOS).save(f"{R}/mipmap-{d}/ic_launcher_round.png")
    s = int(108 * f)
    fg.resize((s, s), Image.LANCZOS).save(f"{R}/mipmap-{d}/ic_launcher_foreground.png")
os.makedirs(f"{R}/values", exist_ok=True)
open(f"{R}/values/ic_launcher_background.xml", "w").write(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1E2227</color>\n</resources>\n')
sp = Image.open(f"{A}/splash.png").convert("RGB")
sp.resize((1280, 720), Image.LANCZOS).save(f"{A}/android/splash-land.png")
port = Image.new("RGB", (1080, 1920), (27, 30, 34))
port.paste(sp.resize((1080, 608), Image.LANCZOS), (0, 656))
port.save(f"{A}/android/splash-port.png")
