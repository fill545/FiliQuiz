#!/usr/bin/env python3
"""Scarica gli avatar ufficiali dei 23 giochi dai siti sorgente.

Ogni gioco ha la sua immagine profilo circolare in app: icona ufficiale
del sito (favicon/apple-touch-icon/manifest). I quattro Dialed
condividono la stessa icona, quindi per loro si usa un ritaglio senza
testo dell'og:image ufficiale di ciascun gioco. Output:
assets/avatars/<id>.png (384x384). Serve in CI: nel repo stanno solo
file di testo, gli avatar si rigenerano dai siti veri.
"""
import io
import os
import urllib.request

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "assets", "avatars")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/131.0 Safari/537.36"}

# id -> URL icona ufficiale del sito sorgente
ICONS = {
    "angle": "https://angle.wtf/logo512.png",
    "crononews": "https://www.ed0.it/quiz/crononews/favicon.png",
    "dailyfeud": "https://www.ed0.it/quiz/dailyfeud/assets/img/apple-touch-icon.png",
    "flagle": "https://flagle-game.com/flagleicon192.png",
    "foodguesser": "https://www.foodguessr.com/android-chrome-512x512.png",
    "guessthehouse": "https://guessthe.house/gthlogo512.png",
    "highguessr": "https://highguessr-449b5.web.app/android-chrome-512x512.png",
    "jetlagged": "https://www.ed0.it/quiz/jetlagged/assets/icon-192.png",
    "frase": "https://www.ed0.it/quiz/it/lafrasefortunata/imgs/la_frase_fortunata.ico",
    "nerdle": "https://nerdlegame.com/logo512.png",
    "parolachiave": "https://www.ed0.it/quiz/parolachiave/img/parola_chiave_icon.ico",
    "quordle": "https://quordlegame.org/images/id/android-chrome-512x512.png?v=2",
    "rankdle": "https://rankdle.com/android-chrome-256x256.png",
    "sizeitup": "https://magnitudle.com/apple-magnitude-icon.png?v=cc9ee905",
    "spotle": "https://spotle.io/icons/icon-512.png",
    "timdle": "https://www.timdle.com/icons/apple-touch-icon.png",
    "timeguessr": "https://timeguessr.com/android-chrome-512x512.png",
    "totoquiz": "https://www.ed0.it/quiz/totoquiz/img/totoquiz_icon.ico",
    "wordle": "https://pietroppeter.github.io/wordle-it/images/parle_logo_512x512.png",
}
# Dialed: og:image ufficiale per gioco, ritaglio senza testo.
DIALED_OG = {
    "dialedcolor": "https://cdn.dialed.gg/api/color/og-image",
    "dialedtoon": "https://cdn.dialed.gg/api/color2/og-image",
    "dialedsound": "https://cdn.dialed.gg/api/sound/og-image",
    "dialedtime": "https://cdn.dialed.gg/api/time/og-image",
}


def fetch_image(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        data = r.read()
    im = Image.open(io.BytesIO(data))
    if getattr(im, "n_frames", 1) > 1:  # .ico: frame più grande
        best = None
        for i in range(im.n_frames):
            im.seek(i)
            if best is None or im.size[0] > best[0]:
                best = (im.size[0], im.copy())
        im = best[1]
    return im.convert("RGBA")


def save(gid, im):
    im.convert("RGBA").resize((384, 384), Image.LANCZOS).save(
        os.path.join(OUT, gid + ".png"), optimize=True)
    print("avatar", gid)


def main():
    os.makedirs(OUT, exist_ok=True)
    for gid, url in ICONS.items():
        im = fetch_image(url)
        if gid == "crononews":  # margine bianco: il giornale non si taglia nel cerchio
            canvas = Image.new("RGBA", (512, 512), (255, 255, 255, 255))
            im.thumbnail((472, 472), Image.LANCZOS)
            canvas.alpha_composite(
                im, ((512 - im.width) // 2, (512 - im.height) // 2))
            im = canvas
        save(gid, im)
    for gid, url in DIALED_OG.items():
        im = fetch_image(url).convert("RGB")
        w, _h = im.size
        canvas = Image.new("RGB", (512, 512), (0, 0, 0))
        if gid == "dialedcolor":
            crop = im.crop((50, 175, 1150, 395)).resize((512, 168), Image.LANCZOS)
            canvas.paste(crop, (0, 172))
        elif gid == "dialedtoon":
            crop = im.crop((755, 35, 955, 575)).resize((190, 512), Image.LANCZOS)
            canvas.paste(crop, (161, 0))
        elif gid == "dialedsound":
            crop = im.crop((80, 185, 944, 395)).resize((512, 150), Image.LANCZOS)
            canvas.paste(crop, (0, 181))
        else:  # dialedtime: anelli a destra
            canvas = im.crop((w - 510, 30, w - 10, 530)).resize((512, 512), Image.LANCZOS)
        save(gid, canvas)
    print("avatar totali:", len(os.listdir(OUT)))


if __name__ == "__main__":
    main()
