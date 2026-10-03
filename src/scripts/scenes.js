// Renderizado de cada escena de la sala Solara del Mar.
// Regla: ninguna cifra ni dato del desarrollo se escribe aquí; todo se lee de D.listing (src/data/solara-data.json,
// fuente oficial: FlexMLS) y D.complex (src/data/complex/solara.json).
import { t, fmtNum, fmtUsd, fmtArea, fmtDate, esc } from './i18n.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const isDesktop = () => window.matchMedia('(min-width: 1024px) and (min-aspect-ratio: 1/1)').matches;

/* ------------------------------------------------------------------ */
/* Media                                                               */
/* ------------------------------------------------------------------ */

export function createMedia(media) {
  const byId = new Map(media.items.map((m) => [m.id, m]));
  // Variantes reales: el ancho efectivo nunca supera el nativo; se quitan duplicados.
  const variants = (id) => {
    const m = byId.get(id);
    if (!m) return [];
    const seen = new Map();
    for (const [k, url] of Object.entries(m.sizes)) {
      const w = Math.min(Number(k), m.width);
      if (!seen.has(url)) seen.set(url, w);
    }
    return [...seen.entries()].map(([url, w]) => ({ url, w })).sort((a, b) => a.w - b.w);
  };
  const srcset = (id) =>
    variants(id)
      .map((v) => `${v.url} ${v.w}w`)
      .join(', ');
  const pick = (id, cssWidth) => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const need = cssWidth * dpr;
    const vs = variants(id);
    return (vs.find((v) => v.w >= need) || vs[vs.length - 1] || {}).url;
  };
  const focal = (id) => {
    const f = byId.get(id)?.focal || [0.5, 0.5];
    return `${Math.round(f[0] * 100)}% ${Math.round(f[1] * 100)}%`;
  };
  const img = (id, { sizes = '100vw', cls = 'scene-img', eager = false, alt, lang = 'en', extra = '' } = {}) => {
    const m = byId.get(id);
    if (!m) return '';
    const a = alt ?? m.label?.[lang] ?? '';
    const vs = variants(id);
    const fallback = (vs.find((v) => v.w >= 1280) || vs[vs.length - 1]).url;
    return `<img class="${cls}" src="${fallback}" srcset="${srcset(id)}" sizes="${sizes}" alt="${esc(a)}" style="object-position:${focal(id)}" ${
      eager ? 'fetchpriority="high"' : 'loading="lazy"'
    } decoding="async" ${extra}>`;
  };
  return { byId, variants, srcset, pick, img, focal };
}

const bboxOf = (pts) => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/* ------------------------------------------------------------------ */
/* Pan & zoom (mapa y lightbox)                                        */
/* ------------------------------------------------------------------ */

export class PanZoom {
  constructor(root, { width, height, reserveT = 0, reserveB = 0 }) {
    this.root = root;
    this.inner = root.querySelector('.pz__inner');
    this.W = width;
    this.H = height;
    this.reserveT = reserveT;
    this.reserveB = reserveB;
    this.pointers = new Map();
    this.inner.style.width = `${width}px`;
    this.inner.style.height = `${height}px`;
    this.onDown = this.onDown.bind(this);
    this.onMove = this.onMove.bind(this);
    this.onUp = this.onUp.bind(this);
    this.onWheel = this.onWheel.bind(this);
    root.addEventListener('pointerdown', this.onDown);
    root.addEventListener('pointermove', this.onMove);
    root.addEventListener('pointerup', this.onUp);
    root.addEventListener('pointercancel', this.onUp);
    root.addEventListener('wheel', this.onWheel, { passive: false });
    root.addEventListener('dblclick', (e) => {
      if (e.target.closest('button,[data-act],[data-place]')) return;
      const r = this.rect;
      this.zoomAt(this.s * 2 > this.maxS ? this.minS / this.s : 2, e.clientX - r.left, e.clientY - r.top, true);
    });
    this.fit();
  }
  get rect() {
    return this.root.getBoundingClientRect();
  }
  fit(animate = false) {
    const r = this.rect;
    const availH = Math.max(80, r.height - this.reserveT - this.reserveB);
    this.minS = Math.min(r.width / this.W, availH / this.H);
    this.maxS = this.minS * 8;
    this.s = this.minS;
    this.x = (r.width - this.W * this.s) / 2;
    this.y = this.reserveT + (availH - this.H * this.s) / 2;
    this.apply(animate);
  }
  /** Centra el punto (px, py) de la imagen a la escala minS × scaleMul. */
  focus(px, py, scaleMul = 3) {
    const r = this.rect;
    const availH = r.height - this.reserveT - this.reserveB;
    this.s = Math.max(this.minS, Math.min(this.maxS, this.minS * scaleMul));
    this.x = r.width / 2 - px * this.s;
    this.y = this.reserveT + availH / 2 - py * this.s;
    this.clamp();
    this.apply(true);
  }
  clamp() {
    const r = this.rect;
    const w = this.W * this.s;
    const h = this.H * this.s;
    const slackX = r.width * 0.35;
    const slackY = r.height * 0.35;
    this.x = Math.min(slackX, Math.max(r.width - w - slackX, this.x));
    this.y = Math.min(slackY + this.reserveT, Math.max(r.height - h - slackY - this.reserveB, this.y));
  }
  apply(animate) {
    const tr = `translate(${this.x}px, ${this.y}px) scale(${this.s})`;
    if (animate && !reduceMotion()) {
      this.inner.animate([{ transform: this.inner.style.transform || tr }, { transform: tr }], { duration: 420, easing: 'cubic-bezier(.22,.61,.36,1)' });
    }
    this.inner.style.transform = tr;
    this.onApply?.(this.s);
  }
  zoomAt(mul, cx, cy, animate = false) {
    const ns = Math.min(this.maxS, Math.max(this.minS, this.s * mul));
    const k = ns / this.s;
    this.x = cx - (cx - this.x) * k;
    this.y = cy - (cy - this.y) * k;
    this.s = ns;
    this.clamp();
    this.apply(animate);
  }
  zoomBtn(mul) {
    const r = this.rect;
    this.zoomAt(mul, r.width / 2, r.height / 2, true);
  }
  onDown(e) {
    if (e.target.closest('button')) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.moved = false;
    this.last = null;
  }
  onMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    const prev = this.pointers.get(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = this.rect;
    if (this.pointers.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      if (!this.moved && Math.abs(dx) + Math.abs(dy) > 1) {
        this.moved = true;
        // Captura solo al arrastrar, para que un toque simple siga llegando al marcador.
        try {
          this.root.setPointerCapture(e.pointerId);
        } catch {}
      }
      this.x += dx;
      this.y += dy;
      this.clamp();
      this.apply(false);
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2 - r.left;
      const cy = (a.y + b.y) / 2 - r.top;
      if (this.last) {
        this.x += cx - this.last.cx;
        this.y += cy - this.last.cy;
        this.zoomAt(d / this.last.d, cx, cy);
      }
      this.last = { d, cx, cy };
      this.moved = true;
    }
  }
  onUp(e) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.last = null;
    if (this.moved) {
      // Evita que un arrastre dispare el "click" de un marcador.
      const stop = (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      this.root.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => this.root.removeEventListener('click', stop, { capture: true }), 60);
      this.onPan?.();
    }
  }
  onWheel(e) {
    e.preventDefault();
    const r = this.rect;
    this.zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
  }
}

export const pzTools = (L) => `
  <div class="pz__tools">
    <button type="button" class="iconbtn" data-pz="in" aria-label="${esc(L.zoomIn)}"><svg class="ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
    <button type="button" class="iconbtn" data-pz="out" aria-label="${esc(L.zoomOut)}"><svg class="ico" viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>
    <button type="button" class="iconbtn" data-pz="fit" aria-label="${esc(L.zoomReset)}"><svg class="ico" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
  </div>`;

export function wirePzTools(el, pz, onFit) {
  el.querySelectorAll('[data-pz]').forEach((b) =>
    b.addEventListener('click', () => {
      const k = b.dataset.pz;
      if (k === 'in') pz.zoomBtn(1.6);
      else if (k === 'out') pz.zoomBtn(1 / 1.6);
      else if (onFit) onFit();
      else pz.fit(true);
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Escenas                                                              */
/* ------------------------------------------------------------------ */

export const CHAPTERS = ['view', 'residences', 'amenities', 'location', 'specs', 'buying', 'overview'];
/** Grupos de fotos de media.json, en el orden de la sala. "unit" lleva además el campo unit (MLS #). */
export const PHOTO_GROUPS = ['view', 'unit', 'amenities', 'development'];
/** Campos de la ficha técnica y del comparador que se pueden resaltar (show_specs). Cada uno enciende una o más filas. */
export const SPEC_FIELDS = {
  price: ['price'],
  areas: ['total', 'ac', 'terraces', 'lot'],
  terraces: ['terraces'],
  lot: ['lot'],
  rooms: ['bedrooms', 'baths'],
  level: ['level'],
  view: ['viewPrimary', 'viewSecondary'],
  parking: ['parking'],
  financing: ['financing'],
  features: ['features'],
  appliances: ['appliances'],
  climate: ['climate'],
  delivery: ['delivery', 'construction'],
  pets: ['pets'],
  amenities: ['amenities'],
  costs: ['hoa'],
  utilities: ['electricity', 'water', 'internet'],
  title: ['title'],
  showing: ['showing'],
};

const ICON_EXPAND = '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>';
const ICON_PHOTO = '<rect x="3.5" y="6" width="17" height="13" rx="2"/><circle cx="12" cy="12.5" r="3.5"/><path d="M8.5 6l1.5-2h4l1.5 2"/>';

export function createScenes(ctx) {
  const { D, M } = ctx;
  const X = D.listing;
  const C = D.complex;
  const MAP = D.map;
  const L = () => t(ctx.lang());
  const lang = () => ctx.lang();
  const S = ctx.state;
  const tx = (o) => (o ? o[lang()] ?? o.en ?? '' : '');
  const stageRect = () => ctx.stageEl.getBoundingClientRect();
  const reserveTop = () => (isDesktop() ? 70 : 60);
  const reserveBottom = () => (isDesktop() ? 20 : ctx.fichaPeek());
  const ids = (g) => D.media.items.filter((m) => m.group === g).map((m) => m.id);
  const unitById = (id) => X.units.find((u) => u.id === id) || null;
  const unitPhotos = (id) => D.media.items.filter((m) => m.group === 'unit' && m.unit === id).map((m) => m.id);
  const area2 = (a) => {
    const [p, s] = fmtArea(a, lang());
    return `${esc(p)}<span class="u2">${esc(s)}</span>`;
  };
  const areaMain = (a) => fmtArea(a, lang())[0];
  // Lotes: el MLS solo da m²; en inglés se agregan los sq ft calculados (1 m² = 10.7639 sq ft).
  const lotMain = (a) => (lang() === 'en' ? `${fmtNum(Math.round(a.m2 * 10.7639), 'en', 0)} sq ft (${fmtNum(a.m2, 'en', 0)} m²)` : `${fmtNum(a.m2, 'es', 0)} m²`);
  const bathsText = (u) => L().bathsValue(u.rooms.bathsFull, u.rooms.bathsHalf);
  const unitViews = (u) => [u.views.primary, u.views.secondary].filter(Boolean).map(tx).filter((v, i, a) => a.indexOf(v) === i).join(' · ');
  const viewsAll = () => {
    const seen = new Map();
    X.units.forEach((u) => [u.views.primary, u.views.secondary].filter(Boolean).forEach((v) => (/local|city|ciudad/i.test(v.en) ? null : seen.set(v.en, tx(v)))));
    return [...seen.values()].join(' · ');
  };
  const kindCounts = () => X.units.reduce((a, u) => ((a[u.kind] = (a[u.kind] || 0) + 1), a), {});
  const legalPricing = () => {
    const p = X.disclaimers.legal.find((l) => l.id === 'pricing-note');
    return p ? `<p class="f-quiet">${esc(p[lang()])}</p>` : '';
  };
  const btnVisit = () => `<button type="button" class="btn btn--small btn--solid" data-act="contact" data-reason="private-visit">${esc(L().ctaVisit)}</button>`;
  const btnAdvisor = () => `<button type="button" class="btn btn--small" data-act="contact" data-reason="call">${esc(L().controls.advisorLong)}</button>`;

  /* ---------- Presentación de fotos: pase lento (la vista) ---------- */
  function slideshow(group) {
    const list = ids(group);
    const el = document.createElement('div');
    el.className = 'layer scene-shade';
    let i = Math.max(0, list.indexOf(S.visual));
    const show = (k, first = false) => {
      const id = list[k];
      const wrap = document.createElement('div');
      wrap.className = 'layer';
      wrap.innerHTML = M.img(id, { eager: first, lang: lang(), cls: `scene-img${reduceMotion() ? '' : ' kenburns'}` });
      el.insertBefore(wrap, el.querySelector('.scene-caption'));
      el.querySelector('.scene-caption').textContent = M.byId.get(id).label[lang()];
      el.querySelector('[data-act="photo"]').dataset.id = id;
      if (!first && !reduceMotion()) {
        wrap.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1400, easing: 'ease-in-out' }).finished.then(() => {
          [...el.querySelectorAll(':scope > .layer')].slice(0, -1).forEach((n) => n.remove());
        });
      } else {
        [...el.querySelectorAll(':scope > .layer')].slice(0, -1).forEach((n) => n.remove());
      }
    };
    el.innerHTML = `<p class="scene-caption"></p>
      <div class="gallery-nav">
        <button type="button" class="iconbtn" data-act="photo" aria-label="${esc(L().enlarge)}"><svg class="ico" viewBox="0 0 24 24">${ICON_EXPAND}</svg></button>
        <button type="button" class="iconbtn" data-slide="prev" aria-label="${esc(L().prev)}"><svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button type="button" class="iconbtn" data-slide="next" aria-label="${esc(L().next)}"><svg class="ico" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
      </div>`;
    show(i, true);
    const advance = (d) => {
      i = (i + d + list.length) % list.length;
      S.visual = list[i];
      show(i);
    };
    const restart = () => {
      clearInterval(el.__timer);
      if (!reduceMotion()) el.__timer = setInterval(() => advance(1), 7000);
    };
    el.querySelectorAll('[data-slide]').forEach((b) =>
      b.addEventListener('click', () => {
        advance(b.dataset.slide === 'next' ? 1 : -1);
        restart();
        ctx.touch(`visual ${list[i]}`);
      }),
    );
    el.__goTo = (id) => {
      const k = list.indexOf(id);
      if (k >= 0 && k !== i) {
        i = k;
        show(i);
        restart();
      }
    };
    restart();
    el.__destroy = () => clearInterval(el.__timer);
    return el;
  }

  /* ---------- Galería con swipe (interiores, rooftop, amenidades) ---------- */
  function gallery(list, title) {
    const el = document.createElement('div');
    el.className = 'layer';
    const start = Math.max(0, list.indexOf(S.visual));
    el.innerHTML = `<div class="gallery" tabindex="0" aria-roledescription="carrusel" aria-label="${esc(title)}">
        ${list
          .map((id, k) => {
            const m = M.byId.get(id);
            return `<figure class="slide" data-id="${id}" aria-label="${esc(L().counter(k + 1, list.length))}">
              ${M.img(id, { lang: lang(), cls: '', eager: Math.abs(k - start) < 1 })}
              <figcaption>${esc(m.label[lang()])}</figcaption></figure>`;
          })
          .join('')}
      </div>
      <div class="gallery-nav">
        <span class="count" aria-live="polite"></span>
        <button type="button" class="iconbtn" data-act="photo" aria-label="${esc(L().enlarge)}"><svg class="ico" viewBox="0 0 24 24">${ICON_EXPAND}</svg></button>
        <button type="button" class="iconbtn" data-g="prev" aria-label="${esc(L().prev)}"><svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
        <button type="button" class="iconbtn" data-g="next" aria-label="${esc(L().next)}"><svg class="ico" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
      </div>`;
    const g = el.querySelector('.gallery');
    const count = el.querySelector('.count');
    const zoom = el.querySelector('[data-act="photo"]');
    let cur = start;
    let userSwipe = false;
    const setCount = () => {
      count.textContent = L().counter(cur + 1, list.length);
      zoom.dataset.id = list[cur];
    };
    const goTo = (k, smooth = true) => {
      cur = (k + list.length) % list.length;
      g.scrollTo({ left: cur * g.clientWidth, behavior: smooth && !reduceMotion() ? 'smooth' : 'auto' });
      setCount();
    };
    el.__goTo = (id) => {
      const k = list.indexOf(id);
      if (k >= 0) goTo(k);
    };
    ['pointerdown', 'touchstart', 'wheel', 'keydown'].forEach((ev) => g.addEventListener(ev, () => (userSwipe = true), { passive: true }));
    let deb;
    g.addEventListener(
      'scroll',
      () => {
        clearTimeout(deb);
        deb = setTimeout(() => {
          const k = Math.round(g.scrollLeft / Math.max(1, g.clientWidth));
          if (k !== cur) {
            cur = k;
            setCount();
          }
          S.visual = list[cur];
          ctx.onVisual?.(list[cur]);
          if (userSwipe) {
            userSwipe = false;
            ctx.touch(`visual ${list[cur]}`);
          }
        }, 140);
      },
      { passive: true },
    );
    el.querySelectorAll('[data-g]').forEach((b) =>
      b.addEventListener('click', () => {
        goTo(cur + (b.dataset.g === 'next' ? 1 : -1));
        ctx.touch(`visual ${list[cur]}`);
      }),
    );
    g.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') goTo(cur + 1);
      if (e.key === 'ArrowLeft') goTo(cur - 1);
    });
    requestAnimationFrame(() => goTo(start, false));
    setCount();
    el.__relayout = () => goTo(cur, false);
    return el;
  }

  const photoScene = (group, { build, title, ficha }) => ({
    title,
    preload: () => ids(group).slice(0, 2).map((id) => [id, 1280]),
    build,
    update(el) {
      if (S.visual && M.byId.get(S.visual)?.group === group) el.__goTo?.(S.visual);
    },
    relayout(el) {
      el.__relayout?.();
    },
    ficha,
  });


  /* ---------- La vista ---------- */
  const view = photoScene('view', {
    title: () => L().chapters.view,
    build: () => slideshow('view'),
    ficha() {
      const U = L().stats;
      const stat = (b, label) => `<li><b>${esc(b)}</b><span>${esc(label)}</span></li>`;
      const prices = X.units.map((u) => u.price.usd);
      const beds = X.units.map((u) => u.rooms.bedrooms);
      const range = (a) => (Math.min(...a) === Math.max(...a) ? `${Math.min(...a)}` : `${Math.min(...a)}–${Math.max(...a)}`);
      return `<h2 class="f-title" id="ficha-title">${esc(tx(X.headline.name))}</h2>
        <p class="f-sub">${esc(tx(X.headline.place))} · ${esc(tx(X.headline.developer))}</p>
        <ul class="stats">
          ${stat(L().fromPrice(fmtUsd(Math.min(...prices), lang())), U.price)}
          ${stat(String(X.units.length), U.available)}
          ${stat(range(beds), U.bedrooms)}
          ${stat(L().kindsLine(kindCounts()), U.kinds)}
          ${stat(tx(X.common.construction), U.construction)}
          ${stat(viewsAll(), U.view)}
        </ul>
        <div class="f-actions"><button type="button" class="btn btn--small" data-act="scene" data-s="residences">${esc(L().ctaResidences)}</button>${btnVisit()}</div>
        ${legalPricing()}`;
    },
  });

  /* ---------- Residencias: las seis unidades del MLS ---------- */
  const unitCover = (id) => unitPhotos(id)[0] || ids('development')[0] || ids('view')[0];
  const unitLine = (u) => L().unitLine(u.rooms.bedrooms, bathsText(u), areaMain(u.areas.ac));
  const residences = {
    title: () => (S.unit ? tx(unitById(S.unit)?.name) : L().chapters.residences),
    preload: () => X.units.slice(0, 3).map((u) => [unitCover(u.id), 640]).filter((p) => p[0]),
    build() {
      const u = unitById(S.unit);
      if (u) {
        const list = unitPhotos(u.id);
        const el = list.length ? gallery(list, tx(u.name)) : emptyUnit(u);
        el.__unit = u.id;
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn btn--small stage-back';
        back.dataset.act = 'unit';
        back.dataset.id = '';
        back.innerHTML = `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg><span>${esc(L().allResidences)}</span>`;
        el.appendChild(back);
        return el;
      }
      const el = document.createElement('div');
      el.className = 'layer';
      el.__unit = null;
      const cards = X.units
        .map((x) => {
          const cover = unitCover(x.id);
          return `<li><button type="button" class="unitcard" data-act="unit" data-id="${x.id}">
            <span class="unitcard__img">${cover ? M.img(cover, { lang: lang(), cls: '', sizes: isDesktop() ? '30vw' : '92vw', alt: '' }) : ''}</span>
            <span class="unitcard__body">
              <span class="unitcard__kind">${esc(L().kinds[x.kind])}</span>
              <span class="unitcard__name">${esc(tx(x.name))}</span>
              <span class="unitcard__line">${esc(unitLine(x))}</span>
              <span class="unitcard__price">${esc(fmtUsd(x.price.usd, lang()))}</span>
            </span></button></li>`;
        })
        .join('');
      el.innerHTML = `<div class="unitscene"><p class="unitscene__kicker">${esc(L().residencesKicker(X.units.length))}</p><ul class="unitgrid">${cards}</ul>
        <p class="unitscene__note">${esc(tx(X.common.moreModels))}</p></div>`;
      return el;
    },
    update(el) {
      if ((el.__unit || null) !== (S.unit || null)) return false;
      if (S.visual && M.byId.get(S.visual)?.unit === S.unit) el.__goTo?.(S.visual);
      return true;
    },
    relayout(el) {
      el.__relayout?.();
    },
    ficha() {
      const u = unitById(S.unit);
      if (!u) {
        const rows = X.units
          .map((x) => `<li><button type="button" class="unitrow" data-act="unit" data-id="${x.id}"><span>${esc(tx(x.short))}</span><span>${esc(fmtUsd(x.price.usd, lang()))}</span></button></li>`)
          .join('');
        return `<h2 class="f-title" id="ficha-title">${esc(L().chapters.residences)}</h2>
          <p class="f-sub">${esc(L().residencesKicker(X.units.length))}</p>
          <ul class="unitrows">${rows}</ul>
          <div class="f-actions"><button type="button" class="btn btn--small" data-act="specs" data-unit="">${esc(L().ctaCompare)}</button>${btnVisit()}</div>
          ${legalPricing()}`;
      }
      const U = L().stats;
      const stat = (b, label) => `<li><b>${esc(b)}</b><span>${esc(label)}</span></li>`;
      const others = X.units
        .filter((x) => x.id !== u.id)
        .map((x) => `<button type="button" class="chipbtn" data-act="unit" data-id="${x.id}">${esc(tx(x.short))}</button>`)
        .join('');
      return `<h2 class="f-title" id="ficha-title">${esc(tx(u.name))}</h2>
        <p class="f-sub">${esc(tx(u.level))} · MLS ${esc(u.id)}</p>
        <ul class="stats">
          ${stat(fmtUsd(u.price.usd, lang()), U.price)}
          ${stat(`${u.rooms.bedrooms} · ${bathsText(u)}`, U.rooms)}
          ${stat(areaMain(u.areas.ac), U.ac)}
          ${stat(areaMain(u.areas.terraces), U.terraces)}
          ${u.areas.lot ? stat(lotMain(u.areas.lot), U.lot) : stat(L().parkingValue(u.parking.spaces), U.parking)}
          ${stat(unitViews(u), U.view)}
        </ul>
        <p class="f-p">${u.features.map((f) => esc(f[lang()])).join(' · ')}</p>
        <div class="f-actions"><button type="button" class="btn btn--small" data-act="specs" data-unit="${u.id}">${esc(L().ctaSpecs)}</button>${btnVisit()}</div>
        <h3 class="f-h">${esc(L().otherResidences)}</h3>
        <div class="legendrow" role="group">${others}</div>
        ${legalPricing()}`;
    },
  };

  function emptyUnit(u) {
    const el = document.createElement('div');
    el.className = 'layer';
    const fallback = ids('development')[0] || ids('view')[0];
    el.innerHTML = `${fallback ? M.img(fallback, { lang: lang(), alt: '', cls: 'scene-img is-dim' }) : ''}<div class="textscene"><p class="f-big">${esc(tx(u.name))}</p><p class="f-p">${esc(L().noUnitPhotos)}</p></div>`;
    return el;
  }

  /* ---------- Amenidades ---------- */
  const firstPhoto = (amenityId) => D.media.items.find((m) => m.amenity === amenityId)?.id;
  const amenities = photoScene('amenities', {
    title: () => L().chapters.amenities,
    build: () => gallery(ids('amenities'), L().amenities.title),
    ficha() {
      const U = L().amenities;
      const items = C.amenities
        .map((a) => {
          const photo = firstPhoto(a.id);
          const on = S.amenity === a.id;
          return photo
            ? `<li><button type="button" class="amen" data-act="amenity" data-id="${a.id}" aria-pressed="${on}"><span>${esc(tx(a.label))}</span><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON_PHOTO}</svg><span class="sr-only">${esc(U.photo)}</span></button></li>`
            : `<li><span class="amen amen--static">${esc(tx(a.label))}</span></li>`;
        })
        .join('');
      return `<h2 class="f-title" id="ficha-title">${esc(U.title)}</h2>
        <ul class="amenlist">${items}</ul>
        <p class="f-quiet">${esc(U.list)}</p>
        <div class="f-actions">${btnVisit()}</div>`;
    },
  });

  /* ---------- Ubicación: mapa con pan & zoom ---------- */
  const placeAt = (id) => MAP.places.find((p) => p.id === id)?.at;
  // El mapa no está en media.json: sus variantes vienen de map.json (scripts/build-map.py).
  const mapSrc = (cssWidth) => {
    const need = cssWidth * Math.min(window.devicePixelRatio || 1, 2);
    const vs = Object.entries(MAP.sizes).map(([w, url]) => ({ w: Math.min(Number(w), MAP.imageWidth), url })).sort((a, b) => a.w - b.w);
    return (vs.find((v) => v.w >= need) || vs[vs.length - 1]).url;
  };
  const placeData = (id) => C.location.places.find((p) => p.id === id);
  const mapsUrl = () => `https://www.google.com/maps/search/?api=1&query=${C.location.lat},${C.location.lng}`;
  const LABEL_OFFSET = { n: [0, -18, 'middle'], s: [0, 26, 'middle'], e: [14, 5, 'start'], w: [-14, 5, 'end'] };
  const location = {
    title: () => L().location.title,
    preload: () => [[MAP.image, 1600]],
    build() {
      const el = document.createElement('div');
      el.className = 'layer';
      const r = stageRect();
      const href = mapSrc(r.width * 2.4);
      const marks = C.location.places
        .map((p) => {
          const at = placeAt(p.id);
          if (!at) return '';
          const [dx, dy, anchor] = LABEL_OFFSET[p.labelSide] || LABEL_OFFSET.e;
          return `<g class="mk${p.primary ? ' mk--primary' : ''}" data-place="${p.id}" data-x="${at[0]}" data-y="${at[1]}" tabindex="0" role="button" aria-label="${esc(tx(p.label))}">
            <circle class="mk__hit" r="22"></circle>
            ${p.primary ? '<circle class="mk__halo" r="15"></circle>' : ''}
            <circle class="mk__dot" r="${p.primary ? 7 : 5}"></circle>
            <text class="mk__label" x="${dx}" y="${dy}" text-anchor="${anchor}">${esc(tx(p.label))}</text></g>`;
        })
        .join('');
      el.innerHTML = `<div class="pz pz--map"><div class="pz__inner">
          <img src="${href}" alt="${esc(L().location.title)}" draggable="false">
          <svg xmlns="${SVGNS}" viewBox="0 0 ${MAP.imageWidth} ${MAP.imageHeight}" role="group" aria-label="${esc(L().location.places)}">${marks}</svg>
        </div>${pzTools(L())}
        <div class="mapscale" aria-hidden="true"><span class="mapscale__bar"></span><span class="mapscale__label"></span></div>
        <p class="mapcredit">${esc(tx(X.disclaimers.mapCredit))}</p></div>`;
      const pzEl = el.querySelector('.pz');
      const svg = el.querySelector('svg');
      const bar = el.querySelector('.mapscale__bar');
      const barLabel = el.querySelector('.mapscale__label');
      const onApply = (s) => {
        // Marcadores y etiquetas a tamaño constante en pantalla, sin importar el zoom.
        svg.querySelectorAll('.mk').forEach((g) => g.setAttribute('transform', `translate(${g.dataset.x} ${g.dataset.y}) scale(${1 / s})`));
        // Barra de escala: la distancia redonda más cercana a ~90 px.
        const mPerCss = MAP.metersPerPixel / s;
        const target = mPerCss * 90;
        const nice = [100, 200, 250, 500, 1000, 2000].reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a));
        bar.style.width = `${Math.round(nice / mPerCss)}px`;
        barLabel.textContent = nice >= 1000 ? `${nice / 1000} km` : L().location.scale(nice);
      };
      const frameAll = () => {
        const pz = el.__pz;
        const all = bboxOf(MAP.places.map((p) => p.at));
        const rr = pz.rect;
        const availH = rr.height - pz.reserveT - pz.reserveB;
        // Encuadra todos los lugares, pero sin dejar ver el borde del mapa a los lados.
        const sFit = Math.max(Math.min((rr.width - 150) / all.w, (availH - 100) / all.h), rr.width / MAP.imageWidth);
        // Un poco hacia abajo: la etiqueta de Solara del Mar va encima de su punto.
        pz.focus(all.x + all.w / 2, all.y + all.h / 2 - 14 / sFit, sFit / pz.minS);
      };
      requestAnimationFrame(() => {
        el.__pz = new PanZoom(pzEl, { width: MAP.imageWidth, height: MAP.imageHeight, reserveT: reserveTop() + 10, reserveB: reserveBottom() });
        el.__pz.onApply = onApply;
        onApply(el.__pz.s);
        if (S.place) this.focusPlace(el, S.place);
        else frameAll();
        wirePzTools(el, el.__pz, frameAll);
        el.__pz.onPan = () => ctx.touch('map pan');
      });
      el.__frameAll = frameAll;
      const act = (e) => {
        const m = e.target.closest('[data-place]');
        if (m) ctx.userPlace(m.dataset.place);
      };
      svg.addEventListener('click', act);
      svg.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          act(e);
        }
      });
      this.decorate(el);
      return el;
    },
    focusPlace(el, id) {
      const at = placeAt(id);
      if (!at || !el.__pz) return;
      el.__pz.focus(at[0], at[1], Math.max(2.4, el.__pz.s / el.__pz.minS));
    },
    decorate(el) {
      el.querySelectorAll('.mk').forEach((g) => g.classList.toggle('is-sel', g.dataset.place === S.place));
    },
    update(el) {
      this.decorate(el);
      if (S.place) this.focusPlace(el, S.place);
      else el.__frameAll?.();
    },
    relayout(el) {
      if (!el.__pz) return;
      el.__pz.reserveB = reserveBottom();
      el.__pz.fit();
      if (S.place) this.focusPlace(el, S.place);
      else el.__frameAll?.();
    },
    ficha() {
      const U = L().location;
      const chips = C.location.places
        .filter((p) => !p.primary)
        .map((p) => `<button type="button" class="chipbtn" data-act="place" data-id="${p.id}" aria-pressed="${S.place === p.id}">${esc(tx(p.label))}</button>`)
        .join('');
      return `<h2 class="f-title" id="ficha-title">${esc(U.title)}</h2>
        <p class="f-sub">${esc(C.location.neighborhood)}, ${esc(C.location.city)}, ${esc(C.location.state)}</p>
        <p class="f-p">${esc(tx(C.location.directions))}</p>
        <ul class="f-list">${C.location.highlights.map((h) => `<li>${esc(tx(h))}</li>`).join('')}</ul>
        <h3 class="f-h">${esc(U.places)}</h3>
        <div class="legendrow" role="group">${chips}</div>
        <div class="f-actions"><a class="btn btn--small" href="${mapsUrl()}" target="_blank" rel="noopener noreferrer">${esc(U.openMaps)}</a>${btnVisit()}</div>
        <p class="f-quiet">${esc(U.schematicNote)}</p>`;
    },
  };

  /* ---------- Ficha técnica de una unidad o comparador de las seis (hoja sobre papel) ---------- */
  const listOf = (items) => items.map((i) => esc(i[lang()])).join(' · ');
  const hoaText = () => {
    const h = X.common.hoa;
    return `${esc(h.currency ? `${h.currency} ${fmtNum(h.amount, lang(), 0)}` : fmtNum(h.amount, lang(), 0))} <span class="u2">${esc(L().specs.perMonth)}${h.currency ? '' : ` · ${esc(L().specs.currencyTbc)}`}</span>`;
  };
  /** Filas por unidad: [campo, etiqueta, html(u)]. Las mismas filas sirven a la hoja de una unidad y al comparador. */
  const unitRows = () => {
    const U = L().specs;
    return [
      [U.areas, [
        ['total', U.total, (u) => area2(u.areas.total)],
        ['ac', U.ac, (u) => area2(u.areas.ac)],
        ['terraces', U.terraces, (u) => area2(u.areas.terraces)],
        ['lot', U.lot, (u) => (u.areas.lot ? esc(lotMain(u.areas.lot)) : '—')],
      ]],
      [U.layout, [
        ['bedrooms', U.bedrooms, (u) => String(u.rooms.bedrooms)],
        ['baths', U.baths, (u) => esc(bathsText(u))],
        ['level', U.level, (u) => esc(tx(u.level))],
        ['parking', U.parking, (u) => esc(L().parkingValue(u.parking.spaces, u.parking.kind))],
      ]],
      [U.view, [
        ['viewPrimary', U.viewPrimary, (u) => esc(tx(u.views.primary) || '—')],
        ['viewSecondary', U.viewSecondary, (u) => esc(tx(u.views.secondary) || '—')],
      ]],
      [U.equipment, [
        ['features', U.features, (u) => listOf(u.features)],
        ['appliances', U.appliances, (u) => listOf(u.appliances)],
        ['climate', U.climate, (u) => esc(tx(u.climate))],
        ['financing', U.financing, (u) => esc(u.sellerFinancing ? U.financingYes : U.financingNo)],
      ]],
    ];
  };
  const commonRows = () => {
    const U = L().specs;
    const K = X.common;
    return [
      [U.development, [
        ['construction', U.construction, esc(`${tx(K.construction)} · ${K.construction.year}`)],
        ['delivery', U.delivery, esc(tx(K.delivery))],
        ['pets', U.pets, esc(K.pets.allowed ? U.petsYes : '—')],
        ['amenities', U.amenities, C.amenities.map((a) => esc(tx(a.label))).join(' · ')],
      ]],
      [U.costs, [['hoa', U.hoa, hoaText()]]],
      [U.services, [
        ['electricity', U.electricity, esc(tx(K.utilities.electricity))],
        ['water', U.water, esc(tx(K.utilities.water))],
        ['internet', U.internet, esc(tx(K.utilities.internet))],
        ['title', U.titleDeed, esc(tx(K.title))],
        ['showing', U.showing, esc(tx(K.showing))],
      ]],
    ];
  };
  const unitPicker = (cur) =>
    `<div class="specpick" role="group" aria-label="${esc(L().specs.pick)}">
      <button type="button" class="chipbtn" data-act="specs" data-unit="" aria-pressed="${!cur}">${esc(L().specs.compare)}</button>
      ${X.units.map((x) => `<button type="button" class="chipbtn" data-act="specs" data-unit="${x.id}" aria-pressed="${cur === x.id}">${esc(tx(x.short))}</button>`).join('')}
    </div>`;
  const specs = {
    title: () => L().specs.title,
    preload: () => [],
    build() {
      const U = L().specs;
      const u = unitById(S.unit);
      const el = document.createElement('div');
      el.className = 'layer';
      el.__unit = u ? u.id : null;
      const row = (field, label, value) => `<div class="specrow" data-row="${field}"><dt>${esc(label)}</dt><dd>${value}</dd></div>`;
      const sec = (title, rows) => `<section class="specsec"><h3>${esc(title)}</h3><dl>${rows}</dl></section>`;
      const common = commonRows()
        .map(([title, rows]) => sec(title, rows.map(([f, l, v]) => row(f, l, v)).join('')))
        .join('');
      const source = `<p class="specsheet__source">${esc(U.source(fmtDate(X.meta.syncedAt, lang())))} ${esc(tx(X.meta.verify).replace(/^[^.]*\.\s*/, ''))}</p>`;
      if (u) {
        const body = unitRows()
          .map(([title, rows]) => sec(title, rows.map(([f, l, fn]) => row(f, l, fn(u))).join('')))
          .join('');
        el.innerHTML = `<div class="sheetscene"><article class="specsheet" aria-labelledby="specsheet-title">
          ${unitPicker(u.id)}
          <p class="specsheet__kicker">${esc(U.kicker(u.id))}</p>
          <h2 class="specsheet__title" id="specsheet-title">${esc(tx(u.name))}</h2>
          <p class="specsheet__sub">${esc(tx(X.headline.name))} · ${esc(tx(X.headline.place))}</p>
          <div class="specrow specrow--price" data-row="price"><dt>${esc(U.price)}</dt><dd>${esc(fmtUsd(u.price.usd, lang()))}</dd></div>
          ${body}${common}${source}
          <div class="specsheet__actions">${btnVisit()}${btnAdvisor()}</div>
        </article></div>`;
      } else {
        // Comparador: una columna por unidad, las mismas filas que la hoja individual.
        const head = `<tr><th scope="col"></th>${X.units.map((x) => `<th scope="col"><button type="button" class="linkbtn" data-act="unit" data-id="${x.id}">${esc(tx(x.short))}</button></th>`).join('')}</tr>`;
        const tr = (f, l, fn) => `<tr class="cmp__row" data-row="${f}"><th scope="row">${esc(l)}</th>${X.units.map((x) => `<td>${fn(x)}</td>`).join('')}</tr>`;
        const groups = [[U.price, [['price', U.price, (x) => `<b>${esc(fmtUsd(x.price.usd, lang()))}</b>`]]], ...unitRows()]
          .map(([title, rows]) => `<tr class="cmp__group"><th colspan="${X.units.length + 1}" scope="rowgroup">${esc(title)}</th></tr>${rows.map(([f, l, fn]) => tr(f, l, fn)).join('')}`)
          .join('');
        el.innerHTML = `<div class="sheetscene"><article class="specsheet specsheet--wide" aria-labelledby="specsheet-title">
          ${unitPicker(null)}
          <p class="specsheet__kicker">${esc(U.compareKicker(X.units.length))}</p>
          <h2 class="specsheet__title" id="specsheet-title">${esc(tx(X.headline.name))}</h2>
          <p class="specsheet__sub">${esc(tx(X.headline.place))} · ${esc(tx(X.headline.type))}</p>
          <div class="cmp" tabindex="0" role="region" aria-label="${esc(U.compare)}"><table class="cmp__table"><thead>${head}</thead><tbody>${groups}</tbody></table></div>
          ${common}${source}
          <div class="specsheet__actions">${btnVisit()}${btnAdvisor()}</div>
        </article></div>`;
      }
      this.decorate(el, false);
      return el;
    },
    decorate(el, scroll = true) {
      const rows = SPEC_FIELDS[S.specField] || [];
      let first = null;
      el.querySelectorAll('[data-row]').forEach((n) => {
        const on = rows.includes(n.dataset.row);
        n.classList.toggle('is-hi', on);
        if (on && !first) first = n;
      });
      if (first) {
        const sc = el.querySelector('.sheetscene');
        const go = () => sc.scrollTo({ top: Math.max(0, first.offsetTop - 90), behavior: scroll && !reduceMotion() ? 'smooth' : 'auto' });
        if (scroll) go();
        else requestAnimationFrame(go);
      }
    },
    update(el) {
      if ((el.__unit || null) !== (S.unit || null)) return false;
      this.decorate(el);
      return true;
    },
    ficha() {
      const U = L().specs;
      const u = unitById(S.unit);
      return `<h2 class="f-title" id="ficha-title">${esc(u ? tx(u.name) : U.compare)}</h2>
        <p class="f-sub">${esc(U.source(fmtDate(X.meta.syncedAt, lang())))}</p>
        <div class="f-actions">${btnVisit()}</div>`;
    },
  };

  /* ---------- Cómo se compra ---------- */
  const buyingPhoto = () => ids('development')[0] || ids('amenities')[0] || ids('view')[0];
  const buying = {
    title: () => L().buying.title,
    preload: () => (buyingPhoto() ? [[buyingPhoto(), 1280]] : []),
    build() {
      const U = L().buying;
      const el = document.createElement('div');
      el.className = 'layer';
      const bg = buyingPhoto();
      el.innerHTML = `${bg ? M.img(bg, { lang: lang(), alt: '', cls: 'scene-img is-dim' }) : ''}<div class="textscene"><h2 class="sr-only">${esc(U.title)}</h2>
        <ol class="steps">
          <li><h3>${esc(U.steps.visit)}</h3><p>${esc(tx(X.common.showing))}.</p></li>
          <li><h3>${esc(U.steps.choose)}</h3><p>${esc(U.choose)}</p></li>
          <li><h3>${esc(U.steps.payment)}</h3><p>${esc(tx(X.buying.payment))}</p></li>
          <li><h3>${esc(U.steps.trust)}</h3><p>${esc(tx(X.buying.trust))}</p></li>
          <li><h3>${esc(U.steps.closing)}</h3><p>${esc(U.closing)}</p></li>
          <li><h3>${esc(U.steps.costs)}</h3><p>${esc(U.costsLine(fmtNum(X.common.hoa.amount, lang(), 0)))}</p></li>
        </ol></div>`;
      return el;
    },
    ficha() {
      const U = L().buying;
      return `<h2 class="f-title" id="ficha-title">${esc(U.confirmTitle)}</h2>
        <ul class="f-list">${U.confirm.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        <div class="f-actions">${btnVisit()}${btnAdvisor()}</div>
        ${legalPricing()}`;
    },
  };

  /* ---------- Ver todo: todas las fotos, por unidad ---------- */
  const overview = {
    title: () => L().overview.title,
    preload: () => [],
    build() {
      const el = document.createElement('div');
      el.className = 'layer';
      const block = (title, list) =>
        list.length
          ? `<section class="thumbsec"><h3>${esc(title)}</h3><div class="thumbs">${list
              .map((id) => {
                const m = M.byId.get(id);
                return `<button type="button" class="thumb" data-act="photo" data-id="${id}">${M.img(id, { lang: lang(), cls: '', sizes: isDesktop() ? '22vw' : '48vw' })}<span>${esc(m.label[lang()])}</span></button>`;
              })
              .join('')}</div></section>`
          : '';
      el.innerHTML = `<div class="thumbscene">${[
        block(L().chapters.view, ids('view')),
        ...X.units.map((u) => block(tx(u.name), unitPhotos(u.id))),
        block(L().chapters.amenities, ids('amenities')),
        block(L().overview.development, ids('development')),
      ].join('')}</div>`;
      return el;
    },
    ficha() {
      const n = D.media.items.filter((m) => PHOTO_GROUPS.includes(m.group)).length;
      return `<h2 class="f-title" id="ficha-title">${esc(L().overview.title)}</h2>
        <p class="f-sub">${esc(L().overview.count(n))}</p>
        <p class="f-p">${esc(L().overview.hint)}</p>
        <div class="f-actions">${btnVisit()}</div>`;
    },
  };

  return { view, residences, amenities, location, specs, buying, overview };
}
