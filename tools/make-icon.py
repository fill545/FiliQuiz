#!/usr/bin/env python3
"""Icona FiliQuiz flat: quadrato arrotondato verde scuro solido,
FQ bianco e punto ambra. Niente blu, niente gradienti/effetti.
Output: windows/icon.ico (multi-size 16..256) e windows/icon.png (256)."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(HERE, "..", "windows")
S = 1024
GREEN = (20, 108, 54, 255)      # verde scuro solido, coerente con l'app
AMBER = (245, 166, 35, 255)     # punto ambra, unico accento
WHITE = (255, 255, 255, 255)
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
                        radius=int(S * 0.235), fill=GREEN)
    font = None
    for path in FONTS:
        if os.path.exists(path):
            font = ImageFont.truetype(path, int(S * 0.40))
            break
    if font is None:
        font = ImageFont.load_default()
    # FQ centrato otticamente, leggermente a sinistra per il punto
    d.text((S * 0.475, S / 2), "FQ", font=font, fill=WHITE, anchor="mm")
    r = int(S * 0.052)
    cx, cy = int(S * 0.795), int(S * 0.635)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=AMBER)
    os.makedirs(OUT_DIR, exist_ok=True)
    img.resize((256, 256), Image.LANCZOS).save(
        os.path.join(OUT_DIR, "icon.png"))
    img.save(os.path.join(OUT_DIR, "icon.ico"),
             sizes=[(16, 16), (24, 24), (32, 32), (48, 48),
                    (64, 64), (128, 128), (256, 256)])
    print("icona flat verde scritta in", OUT_DIR)


if __name__ == "__main__":
    build()
