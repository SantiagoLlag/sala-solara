#!/usr/bin/env python3
"""Selecciona las fotos de Solara del Mar, genera sus variantes WebP y escribe src/data/media.json.

Uso: python3 scripts/build-media.py   (desde sala-solara/)
Lee ../media-src/manifest.json (fotos de FlexMLS y renders/planos de Inmobiliaria FH). Reglas de selección:
  - fuera los duplicados (dupOf), calidad < 3 y cualquier imagen con nota (p. ej. la vista conceptual con IA del MLS);
  - "view": vistas del desarrollo al Arco y al mar (lista VIEW_IDS, en ese orden);
  - "unit": por residencia del MLS, sus fotos (vista y rooftop primero, luego exterior, interiores y planos) más los
    planos y renders de FH de su modelo (MODEL_OF); los renders llevan "(render)" en la etiqueta;
  - "amenities": fotos reales del MLS primero y renders de FH solo para amenidades sin foto;
  - "development": plano maestro y acceso.
Cada foto sale en 640, 1280 y 2000 px de ancho (sin agrandar), WebP q78. La portada es un póster fijo (sin video).
"""
import json
import os
import sys

from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(os.path.dirname(ROOT), 'media-src')
OUT_DIR = os.path.join(ROOT, 'public', 'media', 'img')
WIDTHS = [640, 1280, 2000]
MAX_PER_UNIT = 18

VIEW_IDS = ['mls-26-1832-p47', 'mls-26-2355-p01', 'mls-26-1826-p47', 'mls-26-1834-p01', 'mls-26-1826-p48', 'mls-26-1832-p46', 'fh-gallery-03']
# Póster de portada: vertical (recorte 4:5) y horizontal.
COVER = {'poster': ('mls-26-1832-p47', (1080, 1350)), 'posterLandscape': ('mls-26-1832-p47', (1920, 1080))}
MODEL_OF = {
    '26-1826': ['model:laurel'],
    '26-2355': ['model:pitahaya'],
    '26-1832': ['model:agave'],
    '26-2288': ['model:condo-2rec', 'model:condos'],
    '26-1833': ['model:ph-2rec-1', 'model:ph-2rec-2'],
    '26-1834': ['model:ph-3rec-1', 'model:ph-3rec-2'],
}
UNIT_ORDER = {'view': 0, 'rooftop': 1, 'exterior': 2, 'interiors': 3, 'floorplan': 4}
DEVELOPMENT_IDS = ['fh-proyecto', 'fh-photo-header-desarrollos-solara-del-mar']


def usable(x):
    return not x.get('dupOf') and not x.get('note') and (x.get('quality') or 0) >= 3


def main():
    man = json.load(open(os.path.join(SRC, 'manifest.json'), encoding='utf-8'))
    items = man['items']
    by_id = {x['id']: x for x in items}
    picked = []  # (entrada del manifiesto, grupo de la sala, unit)
    used = set()

    for i in VIEW_IDS:
        x = by_id.get(i)
        if x and usable(x):
            picked.append((x, 'view', None))
            used.add(i)

    for unit, models in MODEL_OF.items():
        own = [x for x in items if x.get('unit') == unit and x['group'] in UNIT_ORDER and usable(x) and x['id'] not in used]
        own.sort(key=lambda x: (UNIT_ORDER[x['group']], -(x.get('quality') or 0)))
        photos = [x for x in own if x['group'] != 'floorplan'][:MAX_PER_UNIT]
        plans = [x for x in own if x['group'] == 'floorplan']
        fh = [x for x in items if x.get('unit') in models and usable(x)]
        # Planos de FH solo si el MLS no trae; renders de FH solo si hay pocas fotos reales.
        fh_plans = [x for x in fh if x['group'] == 'floorplan'] if not plans else []
        fh_renders = [x for x in fh if x['group'] != 'floorplan'] if len(photos) < 8 else []
        for x in photos + fh_renders + plans + fh_plans:
            picked.append((x, 'unit', unit))

    amen_real = [x for x in items if x['group'] == 'amenities' and x.get('source') == 'flexmls' and usable(x)]
    amen_real.sort(key=lambda x: -(x.get('quality') or 0))
    have = {x.get('amenity') for x in amen_real}
    amen_fh = [x for x in items if x['group'] == 'amenities' and x.get('source') == 'fh' and usable(x) and x.get('amenity') not in have]
    for x in amen_real[:14] + amen_fh:
        picked.append((x, 'amenities', None))

    for i in DEVELOPMENT_IDS:
        x = by_id.get(i)
        if x and not x.get('dupOf'):
            picked.append((x, 'development', None))

    os.makedirs(OUT_DIR, exist_ok=True)
    out = []
    for x, group, unit in picked:
        path = os.path.join(SRC, x['file'])
        if not os.path.exists(path):
            sys.exit(f'No encuentro {path}')
        im = ImageOps.exif_transpose(Image.open(path)).convert('RGB')
        sizes = {}
        tw = th = None
        for w in WIDTHS:
            tw = min(w, im.width)
            th = round(im.height * tw / im.width)
            dst = os.path.join(OUT_DIR, f"{x['id']}-{w}.webp")
            if not os.path.exists(dst) or os.path.getmtime(dst) < os.path.getmtime(path):
                im.resize((tw, th), Image.LANCZOS).save(dst, 'WEBP', quality=78, method=6)
            sizes[str(w)] = f"/media/img/{x['id']}-{w}.webp"
        label = dict(x['label'])
        if x.get('kind') == 'render' and 'render' not in label['es'].lower():
            label = {'es': f"{label['es']} (render)", 'en': f"{label['en']} (render)"}
        if x['group'] == 'floorplan' and x.get('source') == 'fh':
            label = {'es': f"{label['es']} · plano del modelo", 'en': f"{label['en']} · model floor plan"}
        e = {
            'id': x['id'],
            'kind': x.get('kind') or 'photo',
            'group': group,
            'sizes': sizes,
            'width': tw,
            'height': th,
            'focal': x.get('focal') or [0.5, 0.5],
            'label': label,
            'source': f"{x.get('source')}:{x['file']}",
        }
        if unit:
            e['unit'] = unit
        if group == 'amenities' and x.get('amenity'):
            e['amenity'] = x['amenity']
        out.append(e)

    # Pósters de portada.
    video = {}
    for key, (iid, (w, h)) in COVER.items():
        x = by_id[iid]
        im = ImageOps.exif_transpose(Image.open(os.path.join(SRC, x['file']))).convert('RGB')
        fx, fy = x.get('focal') or [0.5, 0.5]
        scale = max(w / im.width, h / im.height)
        rw, rh = round(im.width * scale), round(im.height * scale)
        im = im.resize((rw, rh), Image.LANCZOS)
        left = min(max(0, round(fx * rw - w / 2)), rw - w)
        top = min(max(0, round(fy * rh - h / 2)), rh - h)
        dst = os.path.join(ROOT, 'public', 'media', f'cover-{key}.webp')
        im.crop((left, top, left + w, top + h)).save(dst, 'WEBP', quality=76, method=6)
        video[key] = f'/media/cover-{key}.webp'

    media = {'items': out, 'video': {'poster': video['poster'], 'posterLandscape': video['posterLandscape']}}
    with open(os.path.join(ROOT, 'src', 'data', 'media.json'), 'w', encoding='utf-8') as f:
        json.dump(media, f, ensure_ascii=False, indent=2)
        f.write('\n')
    from collections import Counter
    print(Counter((e['group'], e.get('unit')) for e in out))
    total = sum(os.path.getsize(os.path.join(OUT_DIR, n)) for n in os.listdir(OUT_DIR))
    print(f'{len(out)} fotos · {total / 1e6:.1f} MB en public/media/img')


if __name__ == '__main__':
    main()
