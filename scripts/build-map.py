#!/usr/bin/env python3
"""Mapa de ubicación: mosaico de OpenStreetMap (z16) teñido con la paleta de la sala, más la posición de cada lugar.

Uso: python3 scripts/build-map.py   (desde sala-solara/)
Lee los lugares de src/data/complex/solara.json y escribe:
  public/media/img/map-location-{1280,2000,2800}.webp
  src/data/map.json  (tamaño de la imagen, escala y lugares en píxeles de la imagen)
Las teselas se descargan una sola vez (caché en ~/.cache/sala-listing-tiles) respetando la política de uso de OSM:
User-Agent propio, pocas teselas, una a la vez. Atribución obligatoria en pantalla: "© OpenStreetMap contributors".
"""
import io
import json
import math
import os
import time
import urllib.request

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CACHE = os.path.expanduser('~/.cache/sala-listing-tiles')
UA = 'SalaSolara/0.1 (set your contact email here; OSM tile policy requires it)'
Z = 16
PAD = 0.28  # margen alrededor de los lugares, en fracción del recuadro

# Paleta (igual a los tokens de sala.css): papel e tinta marino; el agua en azul grisáceo.
PAPER = (242, 247, 251)
INK = (13, 32, 59)
WATER = (190, 220, 240)
OSM_WATER = (170, 211, 223)


def px(lat, lng, z=Z):
    """Coordenadas globales en píxeles (Web Mercator) a zoom z."""
    n = 256 * 2 ** z
    x = (lng + 180) / 360 * n
    s = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n
    return x, y


def tile(x, y):
    os.makedirs(CACHE, exist_ok=True)
    p = os.path.join(CACHE, f'{Z}-{x}-{y}.png')
    if not os.path.exists(p):
        req = urllib.request.Request(f'https://tile.openstreetmap.org/{Z}/{x}/{y}.png', headers={'User-Agent': UA})
        with urllib.request.urlopen(req, timeout=20) as r:
            data = r.read()
        with open(p, 'wb') as f:
            f.write(data)
        time.sleep(0.3)
    return Image.open(p).convert('RGB')


def tint(im):
    """Agua → azul grisáceo; lo demás → luminancia llevada de tinta a papel (las etiquetas quedan en tinta)."""
    src = im.load()
    out = Image.new('RGB', im.size)
    dst = out.load()
    for yy in range(im.height):
        for xx in range(im.width):
            r, g, b = src[xx, yy]
            if abs(r - OSM_WATER[0]) + abs(g - OSM_WATER[1]) + abs(b - OSM_WATER[2]) < 42:
                dst[xx, yy] = WATER
                continue
            lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
            k = min(1.0, max(0.0, (lum - 0.3) / 0.62)) ** 0.85
            dst[xx, yy] = tuple(round(INK[i] + (PAPER[i] - INK[i]) * k) for i in range(3))
    return out


def main():
    complex_ = json.load(open(os.path.join(ROOT, 'src', 'data', 'complex', 'solara.json'), encoding='utf-8'))
    places = complex_['location']['places']
    pts = [px(p['lat'], p['lng']) for p in places]
    x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
    y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
    w, h = x1 - x0, y1 - y0
    x0, x1 = x0 - w * PAD, x1 + w * PAD
    y0, y1 = y0 - h * PAD, y1 + h * PAD
    tx0, tx1 = int(x0 // 256), int(x1 // 256)
    ty0, ty1 = int(y0 // 256), int(y1 // 256)
    count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1)
    print(f'teselas z{Z}: {count}')
    mosaic = Image.new('RGB', ((tx1 - tx0 + 1) * 256, (ty1 - ty0 + 1) * 256))
    for tx in range(tx0, tx1 + 1):
        for ty in range(ty0, ty1 + 1):
            mosaic.paste(tile(tx, ty), ((tx - tx0) * 256, (ty - ty0) * 256))
    ox, oy = tx0 * 256, ty0 * 256
    crop = (round(x0 - ox), round(y0 - oy), round(x1 - ox), round(y1 - oy))
    im = tint(mosaic.crop(crop))
    W, H = im.size
    out_dir = os.path.join(ROOT, 'public', 'media', 'img')
    os.makedirs(out_dir, exist_ok=True)
    sizes = {}
    for target in (1280, 2000, 2800):
        tw = min(target, W)
        th = round(H * tw / W)
        im.resize((tw, th), Image.LANCZOS).save(os.path.join(out_dir, f'map-location-{target}.webp'), 'WEBP', quality=82, method=6)
        sizes[str(target)] = f'/media/img/map-location-{target}.webp'

    # Metros por píxel de la imagen (para la barra de escala), a la latitud del listing.
    lat0 = complex_['location']['lat']
    mpp = 156543.03392 * math.cos(math.radians(lat0)) / 2 ** Z
    out = {
        'image': 'map-location',
        'imageWidth': W,
        'imageHeight': H,
        'metersPerPixel': round(mpp, 4),
        'sizes': sizes,
        'places': [{'id': p['id'], 'at': [round(pt[0] - x0, 1), round(pt[1] - y0, 1)]} for p, pt in zip(places, pts)],
        'credit': '© OpenStreetMap contributors',
    }
    with open(os.path.join(ROOT, 'src', 'data', 'map.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'mapa {W}x{H} px · {mpp:.2f} m/px · {len(places)} lugares')


if __name__ == '__main__':
    main()
