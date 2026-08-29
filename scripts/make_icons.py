#!/usr/bin/env python3
"""Generate every app icon — web and Android — from one drawing.

    python3 scripts/make_icons.py            # web icons only
    python3 scripts/make_icons.py --android  # …and the Android launcher/splash assets
"""
import os
import sys
from PIL import Image, ImageDraw

BG      = (18, 22, 28)      # --bg
STREET  = (111, 168, 255)   # unfound blue
FOUND   = (53, 211, 154)    # found green
SELECT  = (255, 176, 32)    # selected amber

# A stylised junction drawn in a 100x100 space: the game's own visual language —
# blue streets you have yet to name, one named green, one selected amber.
STREETS = [
    [(6, 30), (44, 30), (58, 22), (94, 22)],
    [(6, 72), (38, 72), (52, 80), (94, 80)],
    [(30, 4), (30, 44), (22, 58), (22, 96)],
    [(72, 4), (72, 34), (80, 46), (80, 96)],
]
FOUND_STREET = [(6, 52), (40, 52), (56, 50), (94, 50)]
SELECTED     = [(50, 4), (50, 40), (46, 52), (46, 96)]


def render(size, pad_ratio=0.0, rounded=True):
    ss = 4                                   # supersample for smooth edges
    px = size * ss
    img = Image.new('RGBA', (px, px), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    radius = int(px * 0.22) if rounded else 0
    d.rounded_rectangle([0, 0, px - 1, px - 1], radius=radius, fill=BG)

    inset = px * pad_ratio
    span = px - 2 * inset
    def to_px(pts):
        return [(inset + x / 100 * span, inset + y / 100 * span) for x, y in pts]

    w = max(2, int(px * 0.055))
    for line in STREETS:
        d.line(to_px(line), fill=STREET, width=w, joint='curve')
    d.line(to_px(SELECTED), fill=SELECT, width=int(w * 1.15), joint='curve')
    d.line(to_px(FOUND_STREET), fill=FOUND, width=int(w * 1.3), joint='curve')

    return img.resize((size, size), Image.LANCZOS)


def circle(size, pad_ratio=0.0):
    """Round icon: the same art clipped to a circle."""
    img = render(size, pad_ratio=pad_ratio, rounded=False)
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size * 4 - 1, size * 4 - 1], fill=255)
    img.putalpha(mask.resize((size, size), Image.LANCZOS))
    return img


def splash(w, h):
    """Launch screen: the app's background with the icon centred."""
    img = Image.new('RGB', (w, h), BG)
    icon = render(int(min(w, h) * 0.32))
    img.paste(icon, ((w - icon.width) // 2, (h - icon.height) // 2), icon)
    return img


for size in (32, 180, 192, 512, 1024):
    render(size).save(f'icons/icon-{size}.png')
# Maskable icons get cropped to a circle, so keep the art inside the safe zone.
render(512, pad_ratio=0.18, rounded=False).save('icons/maskable-512.png')
print('web icons: icon-{32,180,192,512,1024}.png, maskable-512.png')

if '--android' in sys.argv:
    res = 'android/app/src/main/res'
    if not os.path.isdir(res):
        sys.exit('No android/ project — run: npx cap add android')

    launcher = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
    for dpi, size in launcher.items():
        render(size).save(f'{res}/mipmap-{dpi}/ic_launcher.png')
        circle(size).save(f'{res}/mipmap-{dpi}/ic_launcher_round.png')
        # Adaptive foreground: 108dp canvas, art inside the 66% safe zone.
        render(size * 9 // 4, pad_ratio=0.20, rounded=False).save(
            f'{res}/mipmap-{dpi}/ic_launcher_foreground.png')

    with open(f'{res}/values/ic_launcher_background.xml', 'w') as f:
        f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
                f'    <color name="ic_launcher_background">#{BG[0]:02X}{BG[1]:02X}{BG[2]:02X}</color>\n'
                '</resources>\n')

    splashes = {'mdpi': (320, 480), 'hdpi': (480, 800), 'xhdpi': (720, 1280),
                'xxhdpi': (960, 1600), 'xxxhdpi': (1280, 1920)}
    for dpi, (w, h) in splashes.items():
        splash(w, h).save(f'{res}/drawable-port-{dpi}/splash.png')
        splash(h, w).save(f'{res}/drawable-land-{dpi}/splash.png')
    splash(480, 320).save(f'{res}/drawable/splash.png')
    print('android: launcher icons, adaptive foregrounds, background colour, splash screens')
