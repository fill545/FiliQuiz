#!/usr/bin/env python3
"""Icona FiliQuiz flat: quadrato arrotondato blu solido, FQ bianco.
Output: windows/icon.ico (multi-size 16..256) e windows/icon.png (256)."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "..", "windows")
S = 1024
BLUE = (0, 113, 227, 255)
FONTS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "C:/Windows/Fonts/segoeuib.ttf",
    "C:/Windows/Fonts/arialbd.ttf",
]


def build():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    margin = int(S * 0.035)
    d.rounded_rectangle([margin, margin, S - margin, S - margin],
                        radius=int(S * 0.235), fill=BLUE)
    font = None
    for path in FONTS:
        if os.path.exists(path):
            font = ImageFont.truetype(path, int(S * 0.42))
            break
    if font is None:
        font = ImageFont.load_default()
    d.text((S / 2, S / 2), "FQ", font=font, fill=(255, 255, 255, 255),
           anchor="mm")
    os.makedirs(OUT_DIR, exist_ok=True)
    img.resize((256, 256), Image.LANCZOS).save(
        os.path.join(OUT_DIR, "icon.png"))
    img.save(os.path.join(OUT_DIR, "icon.ico"),
             sizes=[(16, 16), (24, 24), (32, 32), (48, 48),
                    (64, 64), (128, 128), (256, 256)])
    print("icona flat scritta in", OUT_DIR)


if __name__ == "__main__":
    build()
