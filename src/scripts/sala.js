// Sala Solara del Mar — máquina de estados, arranque, idioma, escenario y controles.
// Fork de la Sala Vista Vela (y esta de la Sala Privada de Oleada): mismo motor (escenas, "el usuario gana", concierge,
// brief), con seis residencias del MLS en lugar de un solo listing.
import { t, esc, fmtUsd, fmtArea } from './i18n.js';
import { createMedia, createScenes, CHAPTERS, PHOTO_GROUPS, isDesktop, PanZoom, wirePzTools } from './scenes.js';
import { createTools } from './tools.js';
import { createDemoTour } from './tools-demo.js';
import { startVoice, prefetchSession, createWave, createWakeLock, isInAppBrowser } from './voice.js';
import { buildBrief, renderBrief } from './brief.js';
import { USER_WINS_MS, LEAD_ENABLED } from '../config.js';

const $ = (id) => document.getElementById(id);
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const INACTIVITY_END_MS = 4 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Datos y estado                                                       */
/* ------------------------------------------------------------------ */

const D = JSON.parse($('sala-data').textContent);
const X = D.listing;
const M = createMedia(D.media);
const html = document.documentElement;
// Todas las fotos en el orden de la sala (para el lightbox con anterior/siguiente).
const PHOTO_ORDER = PHOTO_GROUPS.flatMap((g) => D.media.items.filter((m) => m.group === g).map((m) => m.id));

const state = {
  lang: html.dataset.lang === 'es' ? 'es' : 'en',
  mode: 'cover', // cover | browse | voice | text | demo | summary
  scene: null,
  visual: null,
  unit: null, // MLS # de la residencia abierta (residencias y ficha técnica); null = cuadrícula o comparador
  specField: null,
  amenity: null,
  place: null,
  contact: null,
  muted: false,
  voiceMode: 'listening',
};
const lang = () => state.lang;
const L = () => t(state.lang);
const tx = (o) => (o ? o[state.lang] ?? o.en : '');

const t0 = performance.now();
const events = [];
function log(type, data = {}) {
  events.push({ t: performance.now() - t0, type, ...data });
}

/* ------------------------------------------------------------------ */
/* Elementos                                                            */
/* ------------------------------------------------------------------ */

const els = {
  cover: $('cover'),
  salon: $('salon'),
  summary: $('summary'),
  stage: $('stage'),
  stageWrap: $('stage-wrap'),
  stageTitle: $('stage-title'),
  ficha: $('ficha'),
  fichaBody: $('ficha-body'),
  fichaHandle: $('ficha-handle'),
  fichaHandleLabel: $('ficha-handle-label'),
  transcript: $('transcript'),
  tlog: $('transcript-log'),
  composer: $('composer'),
  composerInput: $('composer-input'),
  subtitle: $('subtitle'),
  subtitleText: $('subtitle-text'),
  subtitleLive: $('subtitle-live'),
  status: $('status'),
  controls: $('controls'),
  chapters: $('chapters-list'),
  chaptersNav: $('chapters'),
  pending: $('pending'),
  notice: $('notice'),
  contact: $('contact'),
  lightbox: $('lightbox'),
  wave: $('wave'),
  video: $('hero-video'),
};

/* ------------------------------------------------------------------ */
/* Idioma                                                               */
/* ------------------------------------------------------------------ */

function applyStaticUi() {
  const U = L();
  document.querySelectorAll('[data-ui]').forEach((n) => {
    const v = n.dataset.ui.split('.').reduce((o, k) => o?.[k], U);
    if (typeof v === 'string') n.textContent = v;
  });
  els.composerInput.placeholder = U.composer.placeholder;
  $('transcript-title').textContent = U.composer.transcript;
  els.chaptersNav.setAttribute('aria-label', U.chaptersLabel);
  els.salon.setAttribute('aria-label', lang() === 'es' ? 'Sala privada' : 'Private salon');
  document.querySelectorAll('[data-set-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.setLang === lang())));
  if (!els.tlog.children.length) els.tlog.dataset.empty = U.composer.empty;
}

function setLang(l, { user = true } = {}) {
  if (l !== 'es' && l !== 'en') return;
  const changed = l !== state.lang;
  state.lang = l;
  html.lang = l;
  html.dataset.lang = l;
  try {
    localStorage.setItem('sala-lang', l);
  } catch {}
  applyStaticUi();
  if (!changed) return;
  log('lang', { lang: l });
  if (state.mode !== 'cover' && state.mode !== 'summary') {
    renderChapters();
    renderControls();
    rebuildScene();
    if (state.mode === 'browse') caption();
    setStatus();
  }
  if (state.mode === 'summary') renderSummary();
  if (user && conversation) {
    try {
      // Solo cambia el texto de la pantalla: la concierge sigue en el idioma en que el cliente le habla.
      conversation.sendContextualUpdate(`ui_language: ${l} (screen text only; keep answering in the language the client speaks)`);
    } catch {}
  }
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-set-lang]');
  if (b) setLang(b.dataset.setLang);
});

/* ------------------------------------------------------------------ */
/* Escenas                                                              */
/* ------------------------------------------------------------------ */

let lastTouch = -Infinity;
const markTouch = () => (lastTouch = performance.now());
// Última vez que el cliente habló o escribió: si pidió algo por voz después de tocar, la voz manda.
let lastUserSpeech = -Infinity;
const markSpeech = () => (lastUserSpeech = performance.now());
let currentLayer = null;
let currentSceneObj = null;

const sceneCtx = {
  D,
  M,
  state,
  lang,
  stageEl: els.stageWrap,
  fichaPeek: () => fichaReserve(),
  touch: (desc) => userTouched(desc),
  userPlace: (id) => {
    userTouched(`place ${id}`);
    showLocation(id, 'user');
  },
};
const scenes = createScenes(sceneCtx);

function fichaReserve() {
  if (isDesktop()) return 0;
  if (els.ficha.dataset.empty === 'true') return 12;
  const content = els.fichaBody.scrollHeight + 52;
  const open = els.ficha.dataset.open === 'true';
  return Math.min(open ? els.stageWrap.clientHeight * 0.62 : 128, content) + 10;
}

function sceneTitle(id) {
  const s = scenes[id];
  return s?.title ? s.title() : L().chapters[id] || '';
}

function go(id, { source = 'user', force = false } = {}) {
  const sc = scenes[id];
  if (!sc) return false;
  const prev = state.scene;
  state.scene = id;
  renderFicha();
  els.stageTitle.textContent = sceneTitle(id);
  if (currentSceneObj === sc && currentLayer && !force) {
    // update() devuelve false cuando la capa ya no sirve (p. ej. cambió la residencia): se reconstruye con fundido.
    if (sc.update) {
      if (sc.update(currentLayer) === false) swapLayer(sc);
    } else rebuildScene(false);
  } else {
    swapLayer(sc);
  }
  currentSceneObj = sc;
  renderChapters();
  if (state.mode === 'browse') caption();
  if (prev !== id) log('scene', { id, source });
  schedulePreload(id);
  return true;
}

function swapLayer(sc, fade = true) {
  const old = currentLayer;
  old?.__destroy?.();
  const el = sc.build();
  el.classList.add('layer');
  els.stage.appendChild(el);
  currentLayer = el;
  const dur = reduceMotion() ? 180 : 900;
  if (old && fade) {
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur, easing: 'cubic-bezier(.4,0,.2,1)' });
    old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished.then(() => old.remove());
  } else if (old) {
    old.remove();
  }
}

function rebuildScene(fade = false) {
  if (!state.scene) return;
  const sc = scenes[state.scene];
  renderFicha();
  els.stageTitle.textContent = sceneTitle(state.scene);
  swapLayer(sc, fade);
  currentSceneObj = sc;
}

// Precarga la escena siguiente del recorrido cuando el navegador está libre.
const preloaded = new Set();
function schedulePreload(id) {
  const k = CHAPTERS.indexOf(id);
  const next = [CHAPTERS[k + 1], CHAPTERS[k + 2]].filter(Boolean);
  const run = () => {
    for (const n of next) {
      for (const [mid, w] of scenes[n]?.preload?.() || []) {
        const url = mid === D.map.image ? D.map.sizes['1280'] : M.pick(mid, w / Math.min(window.devicePixelRatio || 1, 2));
        if (url && !preloaded.has(url)) {
          preloaded.add(url);
          const im = new Image();
          im.decoding = 'async';
          im.src = url;
        }
      }
    }
  };
  (window.requestIdleCallback || ((f) => setTimeout(f, 400)))(run);
}

const ro = new ResizeObserver(() => {
  if (currentSceneObj?.relayout && currentLayer) currentSceneObj.relayout(currentLayer);
});
ro.observe(els.stageWrap);

/* ---------- Ficha ---------- */

function renderFicha() {
  const sc = scenes[state.scene];
  const htmlF = sc?.ficha ? sc.ficha() : '';
  els.fichaBody.innerHTML = htmlF;
  els.ficha.dataset.empty = htmlF ? 'false' : 'true';
  setFichaOpen(isDesktop() ? fichaDeskOpen : false, false);
  els.fichaBody.scrollTop = 0;
}

// Escritorio: la ficha y la conversación son secciones plegables del panel derecho;
// el estado de la ficha se conserva entre escenas.
let fichaDeskOpen = true;
function setFichaOpen(open, relayout = true) {
  els.ficha.dataset.open = String(open);
  els.fichaHandle.setAttribute('aria-expanded', String(open));
  els.fichaHandleLabel.textContent = isDesktop()
    ? open ? L().details : `${L().details} · ${sceneTitle(state.scene)}`
    : open ? L().less : L().more;
  // El mapa reencuadra cuando la ficha cambia de alto.
  if (relayout && currentSceneObj?.relayout && currentLayer && state.scene === 'location') {
    setTimeout(() => currentSceneObj.relayout(currentLayer), 460);
  }
}
els.fichaHandle.addEventListener('click', () => {
  markTouch();
  const open = els.ficha.dataset.open !== 'true';
  if (isDesktop()) fichaDeskOpen = open;
  setFichaOpen(open);
});

/* ---------- Capítulos ---------- */

function renderChapters() {
  const cur = state.scene;
  els.chapters.innerHTML =
    `<li><button type="button" class="chapters__home" data-act="home" aria-label="${esc(L().home.label)}">${esc(L().chapters.home)}</button></li>` +
    CHAPTERS.map(
      (id) => `<li><button type="button" data-act="scene" data-s="${id}" ${id === cur ? 'aria-current="true"' : ''}>${esc(L().chapters[id])}</button></li>`,
    ).join('');
  const active = els.chapters.querySelector('[aria-current="true"]');
  active?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
}

/* ------------------------------------------------------------------ */
/* Acciones de la sala (las usan las tools, el tacto y el demo)         */
/* ------------------------------------------------------------------ */

function showScene(id, source = 'agent') {
  if (id === 'specs') state.specField = null;
  if (id === 'residences') state.unit = null;
  if (id === 'location') state.place = null;
  if (id === 'amenities') state.amenity = null;
  go(id, { source });
}

function showVisual(id, source = 'agent') {
  const m = M.byId.get(id);
  if (!m) return;
  state.visual = id;
  log('visual', { id, source });
  if (m.group === 'unit') {
    state.unit = m.unit;
    go('residences', { source });
  } else if (m.group === 'development') go('overview', { source });
  else if (PHOTO_GROUPS.includes(m.group)) go(m.group, { source });
}

function showUnit(id, source = 'agent') {
  state.unit = id || null;
  state.visual = null;
  if (id) log('unit', { id, source });
  go('residences', { source });
}

/** unitId: MLS # (ficha de una residencia), null (comparador) o undefined (deja la selección como está). */
function showSpecs(field, unitId, source = 'agent') {
  state.specField = field || null;
  if (unitId !== undefined) state.unit = unitId || null;
  if (field) log('specs', { field, unit: state.unit, source });
  go('specs', { source });
}

function showAmenity(id, source = 'agent') {
  state.amenity = id || null;
  const photo = id ? D.media.items.find((m) => m.amenity === id)?.id : null;
  if (photo) state.visual = photo;
  if (id) log('amenity', { id, source });
  go('amenities', { source });
}

function showLocation(place, source = 'agent') {
  state.place = place || null;
  if (place) log('place', { id: place, source });
  go('location', { source });
}

/* ---------- "El usuario gana" ---------- */

let pendingAction = null;
let pendingTimer = null;
function userActiveRecently(ms = USER_WINS_MS) {
  return performance.now() - lastTouch < ms && lastTouch > lastUserSpeech;
}
function queuePending(fn, what) {
  pendingAction = { fn, what };
  els.pending.textContent = L().pending;
  els.pending.hidden = false;
  if (!reduceMotion()) els.pending.animate([{ opacity: 0, transform: 'translate(-50%, -6px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 320 });
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(clearPending, 25000);
  // La concierge debe saber que la pantalla NO cambió (la herramienta ya le respondió).
  notifyScreen(`screen_deferred: ${what} (the client is exploring on their own; a chip offers to show it)`);
}
function notifyScreen(msg) {
  if (!conversation) return;
  try {
    conversation.sendContextualUpdate(msg);
  } catch {}
}
function clearPending() {
  pendingAction = null;
  els.pending.hidden = true;
}
els.pending.addEventListener('click', () => {
  const p = pendingAction;
  clearPending();
  if (p) {
    lastTouch = -Infinity;
    p.fn();
    log('pending_accepted', { what: p.what });
    notifyScreen(`screen: ${p.what} (the client accepted the chip)`);
  }
});

let idleTimer = null;
function resetIdle() {
  clearTimeout(idleTimer);
  if (conversation) idleTimer = setTimeout(() => endConversation('idle'), INACTIVITY_END_MS);
}

function userTouched(desc) {
  markTouch();
  resetIdle();
  log('touch', { desc });
  if (conversation) {
    try {
      conversation.sendContextualUpdate(`user_viewing: ${desc}`);
    } catch {}
  }
}

// Cualquier toque en el escenario, la ficha o los capítulos cuenta como "el usuario explora".
['pointerdown', 'keydown', 'wheel'].forEach((ev) =>
  [els.stageWrap, els.ficha, els.chaptersNav].forEach((n) => n.addEventListener(ev, markTouch, { passive: true })),
);

/* ------------------------------------------------------------------ */
/* Acciones delegadas ([data-act])                                      */
/* ------------------------------------------------------------------ */

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  switch (a) {
    case 'home':
      returnToCover();
      break;
    case 'scene':
      userTouched(`scene ${b.dataset.s}`);
      if (state.mode === 'summary') backToSalon();
      showScene(b.dataset.s, 'user');
      break;
    case 'contact':
      userTouched('contact form');
      openContact(b.dataset.reason || 'call');
      break;
    case 'photo':
      if (!b.dataset.id) break;
      userTouched(`photo ${b.dataset.id}`);
      openLightbox(b.dataset.id);
      break;
    case 'unit':
      userTouched(b.dataset.id ? `unit ${b.dataset.id}` : 'residences');
      showUnit(b.dataset.id || null, 'user');
      break;
    case 'specs':
      userTouched(b.dataset.unit ? `specs ${b.dataset.unit}` : 'specs compare');
      showSpecs(null, b.dataset.unit || null, 'user');
      break;
    case 'amenity':
      userTouched(`amenity ${b.dataset.id}`);
      showAmenity(b.dataset.id, 'user');
      break;
    case 'place':
      userTouched(`place ${b.dataset.id}`);
      showLocation(state.place === b.dataset.id ? null : b.dataset.id, 'user');
      break;
    default:
  }
});

/* ------------------------------------------------------------------ */
/* Subtítulos y transcript                                              */
/* ------------------------------------------------------------------ */

let subTimer = null;
let subQueue = [];
function subtitleCapacity() {
  const w = els.subtitle.clientWidth || 340;
  const fs = parseFloat(getComputedStyle(els.subtitle).fontSize) || 21;
  return Math.max(48, Math.floor(w / (fs * 0.47)) * 2 - 6);
}

// Parte el texto en bloques de dos líneas, cortando de preferencia en puntuación.
function chunkText(text, max = subtitleCapacity()) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const out = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > max && cur) {
      const m = cur.match(/^(.*[.,;:!?])\s+(\S.*)$/);
      if (m && m[1].length > max * 0.45) {
        out.push(m[1]);
        cur = `${m[2]} ${w}`;
      } else {
        out.push(cur);
        cur = w;
      }
    } else {
      cur = next;
      if (/[.?!]$/.test(cur) && cur.length > max * 0.55) {
        out.push(cur);
        cur = '';
      }
    }
  }
  if (cur) out.push(cur);
  return out;
}

const chunkMs = (c) => Math.max(2000, c.length * 58);

let lastSay = null;
/** Muestra el texto como subtítulo (bloques de 2 líneas). Devuelve cuánto tarda en mostrarse completo (ms). */
function say(role, text) {
  // Las etiquetas de emoción del TTS expresivo ([warm], [neutral]) no se muestran ni van al transcript.
  text = String(text || '').replace(/\[[a-z][a-z ,'-]{1,40}\]\s*/gi, '').trim();
  if (!text) return 0;
  if (role !== 'caption') addTranscript(role, text);
  lastSay = { role, text };
  clearTimeout(subTimer);
  subQueue = chunkText(text);
  const total = subQueue.reduce((a, c) => a + chunkMs(c), 0);
  els.subtitle.dataset.role = role;
  els.subtitleLive.textContent = role === 'example' ? `${L().speaker.example}: ${text}` : text;
  const next = () => {
    const c = subQueue.shift();
    if (!c) return;
    els.subtitleText.textContent = c;
    if (!reduceMotion()) els.subtitleText.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260 });
    if (subQueue.length) subTimer = setTimeout(next, chunkMs(c));
  };
  next();
  return total;
}

function caption() {
  if (state.mode !== 'browse') return;
  els.subtitle.dataset.role = 'caption';
  els.subtitleText.textContent = L().browseCaption[state.scene] || '';
}

function addTranscript(role, text) {
  const li = document.createElement('li');
  li.dataset.role = role;
  const who = role === 'agent' ? L().speaker.agent : role === 'example' ? L().speaker.example : L().speaker.user;
  li.innerHTML = `<span class="who">${esc(who)}</span><p>${esc(text)}</p>`;
  els.tlog.appendChild(li);
  syncTranscriptPresence();
  els.tlog.scrollTop = els.tlog.scrollHeight;
  if (role === 'user') log('user_msg', { text });
  if (role === 'agent') log('agent_msg', { chars: text.length });
}

function setTranscriptOpen(open) {
  els.transcript.dataset.open = String(open);
  $('transcript-toggle').setAttribute('aria-expanded', String(open));
  if (open) {
    els.tlog.scrollTop = els.tlog.scrollHeight;
    if (!els.composer.hidden) setTimeout(() => els.composerInput.focus(), 60);
  }
  renderControls();
}
$('transcript-close').addEventListener('click', () => setTranscriptOpen(false));
$('transcript-toggle').addEventListener('click', () => {
  if (isDesktop()) setTranscriptOpen(els.transcript.dataset.open !== 'true');
});

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  const v = els.composerInput.value.trim();
  if (!v || !conversation) return;
  els.composerInput.value = '';
  addTranscript('user', v);
  resetIdle();
  try {
    markSpeech();
    conversation.sendUserMessage(v);
  } catch (err) {
    console.error(err);
  }
});
els.composerInput.addEventListener('input', () => {
  try {
    conversation?.sendUserActivity?.();
  } catch {}
});

/* ------------------------------------------------------------------ */
/* Estado de voz, onda y controles                                      */
/* ------------------------------------------------------------------ */

function setStatus(key) {
  const U = L().status;
  let k = key;
  if (!k) {
    if (state.mode === 'browse') k = 'browse';
    else if (state.mode === 'demo') k = 'demo';
    else if (state.mode === 'text') k = 'text';
    else if (state.mode === 'voice') k = state.muted ? 'muted' : state.voiceMode === 'speaking' ? 'speaking' : 'listening';
    else k = 'idle';
  }
  els.status.textContent = U[k] || '';
}

let demoSpeaking = false;
const synthetic = new Uint8Array(64);
function levels() {
  if (conversation && state.voiceMode === 'speaking') {
    try {
      return conversation.getOutputByteFrequencyData();
    } catch {
      return null;
    }
  }
  if (demoSpeaking) {
    const tt = performance.now() / 1000;
    for (let i = 0; i < synthetic.length; i++) {
      const v = 0.45 + 0.35 * Math.sin(tt * 5.3 + i * 0.4) * Math.sin(tt * 1.7 + i * 0.13) + 0.2 * Math.sin(tt * 11 + i);
      synthetic[i] = Math.max(0, Math.min(255, v * 170));
    }
    return synthetic;
  }
  return null;
}
const wave = createWave(els.wave, levels);
const wakeLock = createWakeLock();

const ICON = {
  mic: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  micOff: '<path d="M9 9v3a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.7-1.3"/><path d="M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.6 2.8M12 18v3M3 3l18 18"/>',
  write: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/>',
  specs: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20V3.5Z" transform="translate(-1 0)"/><path d="M9 11h6M9 14.5h6M9 18h4"/>',
  all: '<rect x="3.5" y="3.5" width="7" height="7" rx="1"/><rect x="13.5" y="3.5" width="7" height="7" rx="1"/><rect x="3.5" y="13.5" width="7" height="7" rx="1"/><rect x="13.5" y="13.5" width="7" height="7" rx="1"/>',
  advisor: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c1.2-4 4-6 7.5-6s6.3 2 7.5 6"/>',
  hangup: '<path d="M3 14.5c5.3-4.7 12.7-4.7 18 0l-2.4 2.6-3.3-1.4v-2.4a12 12 0 0 0-6.6 0v2.4l-3.3 1.4L3 14.5Z"/>',
  talk: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 5l12 7-12 7V5Z"/>',
  skip: '<path d="M5 5l9 7-9 7V5ZM18 5v14"/>',
  end: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const ctl = (id, icon, label, { aria, pressed, cls = '', disabled = false } = {}) =>
  `<button type="button" class="ctl ${cls}" data-ctl="${id}" ${aria ? `aria-label="${esc(aria)}"` : ''} ${pressed != null ? `aria-pressed="${pressed}"` : ''} ${
    disabled ? 'disabled' : ''
  }><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICON[icon]}</svg><span>${esc(label)}</span></button>`;

function renderControls() {
  const C = L().controls;
  const U = L();
  const adv = ctl('advisor', 'advisor', C.advisor, { aria: C.advisorLong, cls: 'ctl--advisor' });
  const specs = ctl('specs', 'specs', C.specs, { aria: U.specsAria, pressed: state.scene === 'specs' });
  const all = ctl('overview', 'all', C.overview);
  let h = '';
  if (state.mode === 'voice') {
    h =
      ctl('mute', state.muted ? 'micOff' : 'mic', state.muted ? C.unmute : C.mute, { aria: state.muted ? U.unmuteMicAria : U.muteMicAria, pressed: state.muted }) +
      ctl('write', 'write', C.write, { pressed: els.transcript.dataset.open === 'true' }) +
      specs +
      adv +
      ctl('hangup', 'hangup', C.hangup, { aria: U.hangupAria, cls: 'ctl--end' });
  } else if (state.mode === 'text') {
    h =
      specs +
      ctl('write', 'write', C.write, { pressed: els.transcript.dataset.open === 'true' }) +
      all +
      adv +
      ctl('hangup', 'hangup', C.hangup, { aria: U.hangupAria, cls: 'ctl--end' });
  } else if (state.mode === 'demo') {
    const paused = demo?.paused;
    h =
      ctl('demo-pause', paused ? 'play' : 'pause', paused ? C.resume : C.pause, { pressed: !!paused }) +
      ctl('demo-skip', 'skip', C.skip) +
      specs +
      adv +
      ctl('finish', 'end', C.finish, { aria: U.finishAria, cls: 'ctl--end' });
  } else {
    h = specs + ctl('talk', 'talk', C.talk, { disabled: connecting }) + all + adv + ctl('finish', 'end', C.finish, { aria: U.finishAria, cls: 'ctl--end' });
  }
  els.controls.innerHTML = h;
  els.controls.setAttribute('aria-label', lang() === 'es' ? 'Controles de la sala' : 'Salon controls');
  els.composer.hidden = !conversation;
  syncTranscriptPresence();
}
function syncTranscriptPresence() {
  const has = !!conversation || els.tlog.children.length > 0;
  // Escritorio: al aparecer la conversación se despliega solo si hay alto de sobra;
  // en pantallas bajas queda plegada y la ficha conserva el espacio.
  if (has && els.transcript.dataset.has !== 'true' && isDesktop() && window.innerHeight >= 860) {
    els.transcript.dataset.open = 'true';
    $('transcript-toggle').setAttribute('aria-expanded', 'true');
  }
  els.transcript.dataset.has = String(has);
}

els.controls.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ctl]');
  if (!b) return;
  const k = b.dataset.ctl;
  switch (k) {
    case 'mute':
      state.muted = !state.muted;
      try {
        conversation?.setMicMuted(state.muted);
      } catch {}
      log('mute', { on: state.muted });
      renderControls();
      setStatus();
      break;
    case 'write':
      setTranscriptOpen(els.transcript.dataset.open !== 'true');
      break;
    case 'specs':
      userTouched('scene specs');
      showScene('specs', 'user');
      renderControls();
      break;
    case 'overview':
      userTouched('scene overview');
      showScene('overview', 'user');
      break;
    case 'advisor':
      userTouched('contact form');
      openContact('call');
      break;
    case 'hangup':
      endConversation('user');
      break;
    case 'finish':
      if (demo?.running) demo.stop();
      showSummary();
      break;
    case 'talk':
      startConversation();
      break;
    case 'demo-pause':
      if (demo.paused) {
        demo.resume();
        if (lastSay) {
          els.subtitle.dataset.role = lastSay.role;
          els.subtitleText.textContent = chunkText(lastSay.text)[0] || '';
        }
      } else {
        demo.pause();
        els.subtitle.dataset.role = 'caption';
        els.subtitleText.textContent = L().demoTour.paused;
      }
      renderControls();
      break;
    case 'demo-skip':
      demo.skip();
      break;
    default:
  }
});

/* ------------------------------------------------------------------ */
/* Portada                                                              */
/* ------------------------------------------------------------------ */

const landscapeQuery = window.matchMedia('(min-width: 760px) and (orientation: landscape)');

function initCover() {
  const v = els.video;
  const conn = navigator.connection;
  // Sin video en ahorro de datos o red lenta: la portada queda con el poster (mismo encuadre).
  const slowNet = !!conn?.saveData || /(^|-)2g$|^3g$/.test(conn?.effectiveType || '');
  const wantVideo = !reduceMotion() && !slowNet;
  if (wantVideo) v.addEventListener('playing', () => v.classList.add('is-playing'), { once: true });
  // El video no compite con el primer pintado: se pide hasta que la página terminó de cargar.
  const startVideo = () => {
    if (!wantVideo || els.cover.hidden || state.mode !== 'cover') return;
    if (!v.dataset.vertical) return; // Sin video de portada (Solara): se queda el póster.
    if (!v.src) {
      const land = landscapeQuery.matches;
      v.poster = land ? v.dataset.posterLandscape : v.dataset.poster;
      v.preload = 'auto';
      v.src = land ? v.dataset.landscape : v.dataset.vertical;
    }
    v.play().catch(() => {});
  };
  const afterLoad = (fn) => (document.readyState === 'complete' ? fn() : window.addEventListener('load', fn, { once: true }));
  if (reduceMotion()) return;
  // Telón: la línea dorada se abre y revela el video.
  const media = els.cover.querySelector('.cover__media');
  const body = els.cover.querySelector('.cover__body');
  const line = document.createElement('div');
  line.className = 'curtain-line';
  line.setAttribute('aria-hidden', 'true');
  els.cover.appendChild(line);
  const ease = 'cubic-bezier(.65,0,.35,1)';
  line.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 800, easing: ease, fill: 'both' });
  media.animate([{ clipPath: 'inset(50% 0 50% 0)' }, { clipPath: 'inset(50% 0 50% 0)', offset: 0.42 }, { clipPath: 'inset(0 0 0 0)' }], { duration: 2000, easing: ease, fill: 'both' });
  line.animate([{ opacity: 1 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration: 2000, fill: 'both' }).finished.then(() => line.remove());
  body.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 0, offset: 0.6 }, { opacity: 1, transform: 'none' }], { duration: 2300, easing: 'ease-out', fill: 'both' });
  els.cover.querySelector('.horizon span')?.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(0)', offset: 0.7 }, { transform: 'scaleX(1)' }], { duration: 2600, easing: ease, fill: 'both' });
  afterLoad(() => setTimeout(startVideo, 700));
}

function enterSalon(mode) {
  state.mode = mode;
  log('start', { mode, lang: lang() });
  log('mode', { mode });
  const cover = els.cover;
  els.salon.hidden = false;
  if (!reduceMotion()) {
    els.salon.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' });
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' }).finished.then(() => {
      cover.hidden = true;
      els.video.pause();
    });
  } else {
    cover.hidden = true;
    els.video.pause();
  }
  applyStaticUi();
  renderControls();
  // Si regresa desde la portada, retoma la escena donde iba; la primera vez entra por la vista.
  if (state.scene) rebuildScene();
  else go('view', { source: 'system' });
  wave.start();
  setStatus();
  if (mode === 'browse') caption();
}

/** Regresa a la portada desde la sala o el resumen. Cierra la conversación o el recorrido sin pasar por el resumen. */
async function returnToCover() {
  if (state.mode === 'cover') return;
  log('home', { from: state.mode, scene: state.scene });
  connectToken++;
  connecting = false;
  if (demo?.running) demo.stop();
  if (conversation) {
    const c = conversation;
    endingDeliberately = true;
    conversation = null;
    try {
      await c.endSession();
    } catch {}
    endingDeliberately = false;
    finishConversationUi();
  }
  if (els.contact.open) els.contact.close();
  if (els.notice.open) els.notice.close();
  if (els.lightbox.open) els.lightbox.close();
  clearPending();
  wave.stop();
  state.mode = 'cover';
  const cover = els.cover;
  cover.getAnimations().forEach((a) => a.cancel());
  cover.hidden = false;
  const hideRest = () => {
    els.salon.hidden = true;
    els.summary.hidden = true;
  };
  if (els.video.src) els.video.play().catch(() => {});
  if (!reduceMotion()) {
    cover.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' }).finished.then(hideRest);
    cover.querySelector('.cover__body')?.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 900, delay: 150, easing: 'ease-out', fill: 'backwards' });
  } else hideRest();
  window.scrollTo(0, 0);
  $('cover-title')?.focus({ preventScroll: true });
}

$('btn-home').addEventListener('click', returnToCover);
$('btn-browse').addEventListener('click', () => enterSalon('browse'));
$('btn-talk').addEventListener('click', () => {
  if (connecting || conversation) return;
  // El toque en "Conversar" junto al aviso de IA y grabación queda registrado como consentimiento.
  log('consent_ai_notice', { lang: lang() });
  enterSalon('browse');
  startConversation();
});

/* ------------------------------------------------------------------ */
/* Conversación                                                         */
/* ------------------------------------------------------------------ */

let conversation = null;
let convRef = null;
// Id de ElevenLabs de la última conversación de esta visita: el aviso al equipo trae su transcripción.
let lastConversationId = null;
let endingDeliberately = false;
const sourceNow = () => (state.mode === 'demo' ? 'demo' : 'agent');
const toolsApi = createTools({
  D,
  lang,
  userActiveRecently,
  queuePending,
  showScene: (id) => showScene(id, sourceNow()),
  showVisual: (id) => showVisual(id, sourceNow()),
  showUnit: (id) => showUnit(id, sourceNow()),
  showSpecs: (f, unitId) => showSpecs(f, unitId, sourceNow()),
  currentUnit: () => state.unit,
  showAmenity: (id) => showAmenity(id, sourceNow()),
  showLocation: (p) => showLocation(p, sourceNow()),
  openContact: (reason, opts) => openContact(reason, opts),
  log,
});
// Solo en `npm run dev`: permite probar las client tools desde la consola (window.__salaTools.show_specs({field: 'costs'})).
if (import.meta.env.DEV) {
  window.__salaTools = toolsApi.clientTools;
  window.__salaDebug = {
    get state() {
      return state;
    },
    events,
    fakeConversation(c) {
      conversation = c;
      state.mode = 'voice';
      renderControls();
    },
  };
}

// Nunca debe haber más de una concierge: un candado mientras conecta y un token que cancela
// la conexión en vuelo si el cliente cuelga o regresa a la portada antes de que termine.
let connecting = false;
let connectToken = 0;
async function startConversation({ textOnly = false } = {}) {
  if (conversation || connecting) return;
  connecting = true;
  state.muted = false; // cada conversación empieza con el micrófono abierto
  const myToken = ++connectToken;
  if (demo?.running) demo.stop();
  setStatus('connecting');
  renderControls();
  try {
    const conv = await startVoice({
      lang: lang(),
      clientTools: toolsApi.clientTools,
      textOnly,
      onMessage: (role, text) => {
        resetIdle();
        // Subtítulo = la voz de la concierge; lo que dice el cliente va solo al transcript.
        if (role === 'agent') say('agent', text);
        else {
          markSpeech();
          addTranscript('user', text);
        }
      },
      onMode: (mode) => {
        state.voiceMode = mode;
        setStatus();
      },
      onStatus: () => {},
      onDisconnect: () => {
        if (!endingDeliberately && conversation && conversation === convRef) {
          conversation = null;
          finishConversationUi();
          showSummary();
        }
      },
      onUnhandledTool: (call) => log('tool_unhandled', { name: call?.tool_name }),
    });
    convRef = conv;
    if (myToken !== connectToken || conversation) {
      // Se canceló mientras conectaba (colgó, regresó a la portada) o ya hay otra: se cierra esta.
      endingDeliberately = true;
      try {
        await conv.endSession();
      } catch {}
      endingDeliberately = false;
      return;
    }
    conversation = conv;
    try {
      lastConversationId = conv.getId?.() || lastConversationId;
    } catch {}
    state.mode = textOnly ? 'text' : 'voice';
    log('mode', { mode: state.mode });
    wakeLock.on();
    resetIdle();
    try {
      conversation.sendContextualUpdate(`ui_language: ${lang()}. Screen currently shows scene ${state.scene}.`);
    } catch {}
    if (textOnly) setTranscriptOpen(true);
    renderControls();
    setStatus();
  } catch (e) {
    if (myToken !== connectToken) return;
    conversation = null;
    setStatus();
    const reason = e?.reason || 'connect-failed';
    log('voice_unavailable', { reason });
    if (reason === 'no-agent') showNotice('noAgent');
    else if (reason === 'mic-denied') showNotice('micDenied');
    else showNotice('connectError');
  } finally {
    if (myToken === connectToken) connecting = false;
    renderControls();
  }
}

function finishConversationUi() {
  state.muted = false;
  clearTimeout(idleTimer);
  wakeLock.off();
  state.voiceMode = 'listening';
  state.mode = 'browse';
  log('mode', { mode: 'browse' });
  renderControls();
  setStatus();
}

async function endConversation(why = 'user') {
  connectToken++;
  connecting = false;
  const c = conversation;
  endingDeliberately = true;
  conversation = null;
  log('hangup', { why });
  try {
    await c?.endSession();
  } catch {}
  endingDeliberately = false;
  finishConversationUi();
  showSummary();
}

/* ---------- Avisos (sin agente, micrófono, error) ---------- */

function showNotice(kind) {
  const U = L()[kind];
  let actions = '';
  if (kind === 'noAgent') {
    actions = `<button type="button" class="btn btn--solid btn--block" data-n="tour">${esc(U.tour)}</button>
      <button type="button" class="btn btn--block" data-n="browse">${esc(U.browse)}</button>`;
  } else if (kind === 'micDenied') {
    actions = `<button type="button" class="btn btn--solid btn--block" data-n="text">${esc(U.write)}</button>
      <button type="button" class="btn btn--block" data-n="browse">${esc(U.browse)}</button>`;
  } else {
    actions = `<button type="button" class="btn btn--solid btn--block" data-n="retry">${esc(U.retry)}</button>
      <button type="button" class="btn btn--block" data-n="browse">${esc(U.browse)}</button>`;
  }
  els.notice.innerHTML = `<div class="horizon"><span></span></div><h2 id="notice-title">${esc(U.title)}</h2><p>${esc(U.body)}</p>
    ${kind === 'micDenied' && isInAppBrowser() ? `<p>${esc(U.inApp)}</p>` : ''}
    <div class="notice__actions">${actions}</div>`;
  els.notice.showModal();
  els.notice.querySelectorAll('[data-n]').forEach((b) =>
    b.addEventListener('click', () => {
      els.notice.close();
      const a = b.dataset.n;
      if (a === 'tour') startDemo();
      else if (a === 'text') startConversation({ textOnly: true });
      else if (a === 'retry') startConversation();
      else caption();
    }),
  );
}

/* ------------------------------------------------------------------ */
/* Recorrido guiado de demostración                                     */
/* ------------------------------------------------------------------ */

let demo = null;
function startDemo() {
  state.mode = 'demo';
  log('mode', { mode: 'demo' });
  lastTouch = -Infinity;
  demo = createDemoTour({
    X: D.listing,
    C: D.complex,
    tools: toolsApi.clientTools,
    sala: {
      lang,
      say: (role, text) => say(role, text),
      speaking: (on) => {
        demoSpeaking = on;
        state.voiceMode = on ? 'speaking' : 'listening';
      },
      onDone: () => {
        state.mode = 'browse';
        log('mode', { mode: 'browse' });
        renderControls();
        setStatus();
        setTimeout(() => {
          els.subtitle.dataset.role = 'caption';
          els.subtitleText.textContent = L().demoTour.done;
        }, 2500);
      },
    },
  });
  renderControls();
  setStatus();
  say('caption', L().demoTour.intro);
  els.subtitle.dataset.role = 'caption';
  setTimeout(() => demo.start(), 2600);
}

/* ------------------------------------------------------------------ */
/* Hoja de contacto                                                     */
/* ------------------------------------------------------------------ */

/**
 * Aviso al equipo: manda el formulario, el id de la conversación y el brief compacto a /api/lead. Sin esperar la
 * respuesta (keepalive: sobrevive si el cliente cierra la pestaña) y sin romper nada si falla.
 */
function sendLead(c) {
  try {
    let conversationId = lastConversationId;
    try {
      conversationId = conversation?.getId?.() || conversationId;
    } catch {}
    // El brief en español: el equipo lee español aunque el cliente vea la sala en inglés.
    const b = buildBrief(events, state, D, 'es');
    const body = {
      name: c.name,
      channel: c.channel,
      value: c.value,
      window: c.window,
      reason: c.reason,
      lang: lang(),
      conversationId: conversationId || null,
      brief: { ...b.facts, pending: b.pending },
    };
    fetch('/api/lead', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => log('lead_sent', { status: r.status }))
      .catch(() => log('lead_sent', { status: 0 }));
  } catch {
    log('lead_sent', { status: -1 });
  }
}

let contactResolve = null;
function openContact(reason = 'call', { fromTool = false } = {}) {
  return new Promise((resolve) => {
    if (contactResolve) contactResolve('dismissed');
    contactResolve = resolve;
    const U = L().contact;
    const reasons = Object.keys(U.reasons);
    const legal = X.disclaimers.legal.map((x) => `<span class="legal__item">${esc(x[lang()])}</span>`).join('');
    log('contact_open', { reason, fromTool });
    els.contact.innerHTML = `
      <div class="sheet__head"><h2 id="contact-title">${esc(U.title)}</h2>
        <button type="button" class="iconbtn" data-close aria-label="${esc(L().close)}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="sheet__body">
        <form id="contact-form" novalidate>
          <p class="sheet__intro">${esc(U.intro)}</p>
          <div class="field"><label for="cf-reason">${esc(U.reason)}</label>
            <select id="cf-reason" name="reason">${reasons.map((r) => `<option value="${r}" ${r === reason ? 'selected' : ''}>${esc(U.reasons[r])}</option>`).join('')}</select></div>
          <div class="field"><label for="cf-name">${esc(U.name)}</label>
            <input id="cf-name" name="name" type="text" autocomplete="name" required aria-describedby="cf-name-err"><p class="field__err" id="cf-name-err" hidden></p></div>
          <fieldset class="field"><legend>${esc(U.channel)}</legend>
            <div class="seg">${Object.entries(U.channels)
              .map(([k, v], i) => `<label><input type="radio" name="channel" value="${k}" ${i === 0 ? 'checked' : ''}><span>${esc(v)}</span></label>`)
              .join('')}</div></fieldset>
          <div class="field"><label for="cf-value" id="cf-value-label"></label>
            <input id="cf-value" name="value" required aria-describedby="cf-value-err"><p class="field__err" id="cf-value-err" hidden></p></div>
          <div class="field"><label for="cf-window">${esc(U.window)}</label>
            <select id="cf-window" name="window">${Object.entries(U.windows)
              .map(([k, v]) => `<option value="${k}" ${k === 'unsure' ? 'selected' : ''}>${esc(v)}</option>`)
              .join('')}</select></div>
          <div class="field"><label class="check"><input id="cf-consent" name="consent" type="checkbox" aria-describedby="cf-consent-err"><span>${esc(U.consent)}</span></label>
            <p class="field__err" id="cf-consent-err" hidden></p></div>
          <p class="f-quiet">${esc(U.privacy)}</p>
          <div class="notice__actions">
            <button type="submit" class="btn btn--solid btn--block">${esc(U.submit)}</button>
            <button type="button" class="btn btn--block" data-close>${esc(U.cancel)}</button>
          </div>
        </form>
        <footer class="legal legal--sheet">${legal}</footer>
      </div>`;
    const f = els.contact.querySelector('form');
    const valueInput = f.querySelector('#cf-value');
    const syncChannel = () => {
      const ch = f.channel.value;
      const lbl = ch === 'email' ? U.contactEmail : ch === 'call' ? U.contactCall : U.contactWhatsapp;
      f.querySelector('#cf-value-label').textContent = lbl;
      valueInput.type = ch === 'email' ? 'email' : 'tel';
      valueInput.autocomplete = ch === 'email' ? 'email' : 'tel';
      valueInput.inputMode = ch === 'email' ? 'email' : 'tel';
    };
    f.querySelectorAll('input[name="channel"]').forEach((r) => r.addEventListener('change', syncChannel));
    syncChannel();
    const setErr = (id, msg) => {
      const p = f.querySelector(`#${id}-err`);
      const input = f.querySelector(`#${id}`);
      p.hidden = !msg;
      p.textContent = msg || '';
      input.setAttribute('aria-invalid', msg ? 'true' : 'false');
      return !msg;
    };
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = f.name.value.trim();
      const ch = f.channel.value;
      const value = valueInput.value.trim();
      let ok = setErr('cf-name', name ? '' : U.required);
      let vErr = '';
      if (!value) vErr = U.required;
      else if (ch === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) vErr = U.invalidEmail;
      else if (ch !== 'email' && value.replace(/\D/g, '').length < 10) vErr = U.invalidPhone;
      ok = setErr('cf-value', vErr) && ok;
      ok = setErr('cf-consent', f.consent.checked ? '' : U.consentRequired) && ok;
      if (!ok) {
        f.querySelector('[aria-invalid="true"]')?.focus();
        return;
      }
      state.contact = { result: 'submitted', reason: f.reason.value, name, channel: ch, value, window: f.window.value };
      log('contact_result', { result: 'submitted', reason: state.contact.reason, channel: ch, window: state.contact.window });
      // Con el canal apagado (vista privada) los datos se quedan en memoria de este dispositivo.
      if (LEAD_ENABLED) sendLead(state.contact);
      const chName = U.channels[ch];
      els.contact.querySelector('.sheet__body').innerHTML = `<div class="sheet__done">
          <div class="horizon" style="width:72px"><span></span></div>
          <h3 class="f-title">${esc(U.doneTitle)}</h3>
          <p class="big">${esc(U.done(chName))}</p>
          <p class="f-quiet">${esc(LEAD_ENABLED ? U.doneNote : U.doneNotePreview)}</p>
          <div class="notice__actions"><button type="button" class="btn btn--solid btn--block" data-close>${esc(U.back)}</button></div>
        </div><footer class="legal legal--sheet">${legal}</footer>`;
      els.contact.querySelector('[data-close]').focus();
      const r = contactResolve;
      contactResolve = null;
      r?.('submitted');
      if (conversation) {
        try {
          conversation.sendContextualUpdate(`contact_form: submitted (preferred channel: ${ch}, reason: ${state.contact.reason}).`);
        } catch {}
      }
    });
    els.contact.addEventListener(
      'close',
      () => {
        if (contactResolve) {
          log('contact_result', { result: 'dismissed' });
          const r = contactResolve;
          contactResolve = null;
          r('dismissed');
        }
      },
      { once: true },
    );
    els.contact.showModal();
    setTimeout(() => f.querySelector('#cf-name')?.focus(), 60);
  });
}
els.contact.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]') || e.target === els.contact) els.contact.close();
});

/* ------------------------------------------------------------------ */
/* Lightbox: foto con zoom, anterior y siguiente                        */
/* ------------------------------------------------------------------ */

let lightboxPz = null;
let lightboxId = null;
function openLightbox(id) {
  const m = M.byId.get(id);
  if (!m) return;
  lightboxId = id;
  const k = PHOTO_ORDER.indexOf(id);
  const vs = M.variants(id);
  const src = vs[vs.length - 1].url;
  const legal = X.disclaimers.legal.filter((x) => x.id !== 'pricing-note').map((x) => `<span class="legal__item">${esc(x[lang()])}</span>`).join('');
  const nav = (dir, icon, label) =>
    `<button type="button" class="iconbtn lightbox__nav lightbox__nav--${dir}" data-lb="${dir}" aria-label="${esc(label)}"><svg class="ico" viewBox="0 0 24 24"><path d="${icon}"/></svg></button>`;
  els.lightbox.innerHTML = `
    <p class="lightbox__caption"><span class="tag tag--static">${esc(m.label[lang()])}</span><span class="lightbox__count">${esc(L().counter(k + 1, PHOTO_ORDER.length))}</span></p>
    <button type="button" class="iconbtn lightbox__close" data-close aria-label="${esc(L().close)}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="pz pz--photo"><div class="pz__inner"><img src="${src}" alt="${esc(m.label[lang()])}" draggable="false"></div>
      <div class="pz__tools">
        <button type="button" class="iconbtn" data-pz="in" aria-label="${esc(L().zoomIn)}"><svg class="ico" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
        <button type="button" class="iconbtn" data-pz="out" aria-label="${esc(L().zoomOut)}"><svg class="ico" viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>
        <button type="button" class="iconbtn" data-pz="fit" aria-label="${esc(L().zoomReset)}"><svg class="ico" viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </div>
      ${nav('prev', 'M15 5l-7 7 7 7', L().prev)}${nav('next', 'M9 5l7 7-7 7', L().next)}</div>
    <footer class="legal">${legal}</footer>`;
  if (!els.lightbox.open) els.lightbox.showModal();
  requestAnimationFrame(() => {
    lightboxPz = new PanZoom(els.lightbox.querySelector('.pz'), { width: m.width, height: m.height, reserveT: 56, reserveB: 48 });
    wirePzTools(els.lightbox, lightboxPz);
    lightboxPz.onPan = () => userTouched(`zoom ${id}`);
  });
  log('lightbox', { id });
}
function stepLightbox(d) {
  const k = PHOTO_ORDER.indexOf(lightboxId);
  if (k < 0) return;
  openLightbox(PHOTO_ORDER[(k + d + PHOTO_ORDER.length) % PHOTO_ORDER.length]);
}
els.lightbox.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) els.lightbox.close();
  const n = e.target.closest('[data-lb]');
  if (n) stepLightbox(n.dataset.lb === 'next' ? 1 : -1);
});
els.lightbox.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight') stepLightbox(1);
  if (e.key === 'ArrowLeft') stepLightbox(-1);
});

/* ------------------------------------------------------------------ */
/* Resumen al terminar                                                  */
/* ------------------------------------------------------------------ */

function showSummary() {
  if (demo?.running) demo.stop();
  if (els.contact.open) els.contact.close();
  if (els.lightbox.open) els.lightbox.close();
  log('end', {});
  state.mode = 'summary';
  wave.stop();
  clearPending();
  els.salon.hidden = true;
  els.summary.hidden = false;
  renderSummary();
  window.scrollTo(0, 0);
  els.summary.focus();
}

function renderSummary() {
  const U = L().summary;
  const S = L().stats;
  const brief = buildBrief(events, state, D, lang());
  const legal = X.disclaimers.legal.map((x) => `<span class="legal__item">${esc(x[lang()])}</span>`).join('');
  // Escenas por tiempo de permanencia (sin "Ver todo" ni la ficha, que son de consulta).
  const seen = brief.facts.scenes.filter((id) => id !== 'overview').slice(0, 3);
  // Tarjeta: las residencias que abrió (en orden de visita) o, si no abrió ninguna, las seis.
  const opened = [...new Set(events.filter((e) => e.type === 'unit' || (e.type === 'specs' && e.unit)).map((e) => e.id || e.unit))];
  const shown = (opened.length ? opened : X.units.map((u) => u.id)).map((id) => X.units.find((u) => u.id === id)).filter(Boolean);
  els.summary.innerHTML = `<div class="summary__wrap">
    <div class="summary__top"><img src="/brand/ronival-logo-white-800.webp" alt="Ronival Real Estate" width="800" height="237">
      <div class="langtoggle" role="group" aria-label="Idioma / Language"><button type="button" data-set-lang="es" lang="es" aria-pressed="${lang() === 'es'}">ES</button><button type="button" data-set-lang="en" lang="en" aria-pressed="${
        lang() === 'en'
      }">EN</button></div></div>
    <h1 id="summary-title">${esc(U.title)}</h1>
    <p class="lead">${esc(U.subtitle)}</p>
    <article class="sumcard">
      <h2>${esc(tx(X.headline.name))}</h2>
      <p class="f-sub">${esc(tx(X.headline.place))} · ${esc(opened.length ? U.opened : U.allUnits)}</p>
      <dl class="f-dl">
        ${shown
          .map((u) => `<dt>${esc(tx(u.short))}</dt><dd>${esc(fmtUsd(u.price.usd, lang()))} · ${esc(L().unitLine(u.rooms.bedrooms, L().bathsValue(u.rooms.bathsFull, u.rooms.bathsHalf), fmtArea(u.areas.ac, lang())[0]))}</dd>`)
          .join('')}
      </dl>
    </article>
    <h2>${esc(U.seen)}</h2>
    ${
      seen.length
        ? `<div class="summary__chips">${seen.map((id) => `<button type="button" class="chipbtn" data-act="scene" data-s="${id}">${esc(L().chapters[id])}</button>`).join('')}</div>`
        : `<p>${esc(U.nothing)}</p>`
    }
    <h2>${esc(U.confirmTitle)}</h2>
    <ul class="plain">${L()
      .buying.confirm.map((c) => `<li>${esc(c)}</li>`)
      .join('')}</ul>
    <div class="summary__actions">
      <button type="button" class="btn btn--solid" id="sum-visit">${esc(L().ctaVisit)}</button>
      <button type="button" class="btn" id="sum-back">${esc(U.back)}</button>
      <button type="button" class="btn" data-act="home">${esc(L().home.button)}</button>
    </div>
    <section class="memo" aria-labelledby="memo-title">
      <h2 id="memo-title">${esc(U.internalTitle)}</h2>
      <p class="memo__note">${esc(U.internalNote)}</p>
      ${renderBrief(brief)}
    </section>
    <footer class="legal legal--summary">${legal}</footer>
  </div>`;
  $('sum-back').addEventListener('click', backToSalon);
  $('sum-visit').addEventListener('click', () => openContact('private-visit'));
}

function backToSalon() {
  els.summary.hidden = true;
  els.salon.hidden = false;
  state.mode = 'browse';
  log('mode', { mode: 'browse' });
  wave.start();
  renderControls();
  setStatus();
  if (!state.scene) go('view');
  else rebuildScene();
  caption();
}

/* ------------------------------------------------------------------ */
/* Teclado                                                              */
/* ------------------------------------------------------------------ */

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && els.transcript.dataset.open === 'true' && !isDesktop()) setTranscriptOpen(false);
});

window.addEventListener('pagehide', () => {
  try {
    conversation?.endSession();
  } catch {}
});

/* ------------------------------------------------------------------ */
/* Arranque                                                             */
/* ------------------------------------------------------------------ */

applyStaticUi();
initCover();

// Deja lista la conexión (signed URL + SDK) para que "Conversar" responda rápido; se renueva cada 8 min.
const warmVoice = () => {
  if (!conversation && !connecting) prefetchSession(lang());
};
if (document.readyState === 'complete') setTimeout(warmVoice, 1200);
else window.addEventListener('load', () => setTimeout(warmVoice, 1200), { once: true });
setInterval(warmVoice, 8 * 60 * 1000);
