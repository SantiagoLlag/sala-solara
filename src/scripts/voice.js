// Wrapper de ElevenLabs + onda dorada y Wake Lock. Sin cama sonora: los videos del listing no traen audio.
// Modo con agente: /api/session → signed URL (agente privado) o PUBLIC_ELEVENLABS_AGENT_ID.
// Modo sin agente: startVoice lanza { reason: 'no-agent' } y la sala ofrece el recorrido guiado.
import { SEND_LANGUAGE_OVERRIDE } from '../config.js';

const PUBLIC_AGENT_ID = (import.meta.env.PUBLIC_ELEVENLABS_AGENT_ID || '').trim();

const fail = (reason, cause) => Object.assign(new Error(reason), { reason, cause });

// Prefetch: la signed URL se pide al cargar la sala y se renueva; cada URL se usa una sola vez.
let prefetched = null; // { at, lang, promise }
const FRESH_MS = 8 * 60 * 1000;
// Un agente por idioma: la signed URL depende del idioma del botón EN/ES.
export function prefetchSession(lang) {
  const promise = fetchSession(lang);
  prefetched = { at: Date.now(), lang, promise };
  // El SDK (~600 KB) solo se descarga si hay concierge conectada.
  promise.then((s) => s?.mode === 'agent' && import('@elevenlabs/client').catch(() => {}));
}
export async function getSession(lang) {
  const ok = prefetched && prefetched.lang === lang && Date.now() - prefetched.at < FRESH_MS;
  const p = ok ? prefetched.promise : null;
  prefetched = null;
  const s = p ? await p : null;
  if (s && s.mode === 'agent' && s.signedUrl) return s;
  return fetchSession(lang);
}
async function fetchSession(lang) {
  try {
    const q = lang === 'es' || lang === 'en' ? `?lang=${lang}` : '';
    const res = await fetch(`/api/session${q}`, { cache: 'no-store', headers: { Accept: 'application/json' } });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { mode: 'no-agent' };
    return await res.json();
  } catch {
    return { mode: 'no-agent' };
  }
}

/** ¿Navegador dentro de una app (WhatsApp, Instagram, Facebook)? El micrófono suele fallar ahí. */
export const isInAppBrowser = () => /(Instagram|FBAN|FBAV|WhatsApp|Line\/|GSA\/)/i.test(navigator.userAgent || '');

/**
 * Inicia la conversación. Lanza Error con .reason: 'no-agent' | 'mic-denied' | 'connect-failed'.
 */
export async function startVoice({ lang, clientTools, textOnly = false, onMessage, onMode, onStatus, onDisconnect, onUnhandledTool }) {
  const session = await getSession(lang);
  let cfg = null;
  if (session.mode === 'agent' && session.signedUrl) cfg = { signedUrl: session.signedUrl, connectionType: 'websocket' };
  else if (PUBLIC_AGENT_ID) cfg = { agentId: PUBLIC_AGENT_ID, connectionType: 'webrtc' };
  if (!cfg) throw fail(session.mode === 'error' ? 'connect-failed' : 'no-agent');

  if (!textOnly) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((tr) => tr.stop());
    } catch (e) {
      throw fail('mic-denied', e);
    }
  }

  try {
    const options = {
      ...cfg,
      clientTools,
      onConnect: () => onStatus?.('connected'),
      onDisconnect: (details) => onDisconnect?.(details),
      onError: (message, context) => console.error('[sala] conversation error:', message, context),
      onModeChange: ({ mode }) => onMode?.(mode),
      onStatusChange: ({ status }) => onStatus?.(status),
      onMessage: (payload) => {
        const role = payload.role === 'agent' || payload.source === 'ai' ? 'agent' : 'user';
        onMessage?.(role, payload.message);
      },
      onUnhandledClientToolCall: (call) => onUnhandledTool?.(call),
    };
    if (textOnly) options.textOnly = true;
    if (SEND_LANGUAGE_OVERRIDE) options.overrides = { agent: { language: lang } };
    // Carga diferida: el SDK (con LiveKit) no pesa en el primer pintado.
    const { Conversation } = await import('@elevenlabs/client');
    return await Conversation.startSession(options);
  } catch (e) {
    throw fail('connect-failed', e);
  }
}

/* ------------------------------------------------------------------ */
/* Onda dorada: una línea de horizonte que responde a la voz.           */
/* ------------------------------------------------------------------ */

export function createWave(canvas, getLevels) {
  const c2d = canvas.getContext('2d');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0;
  let energy = 0;
  let phase = 0;
  const bands = new Float32Array(8);
  const size = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const frame = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const data = getLevels();
    let target = 0;
    if (data && data.length) {
      const per = Math.floor(data.length / bands.length) || 1;
      for (let b = 0; b < bands.length; b++) {
        let s = 0;
        for (let i = b * per; i < (b + 1) * per && i < data.length; i++) s += data[i];
        const v = s / per / 255;
        bands[b] += (v - bands[b]) * 0.35;
        target += bands[b];
      }
      target /= bands.length;
    } else {
      for (let b = 0; b < bands.length; b++) bands[b] *= 0.9;
    }
    energy += (target - energy) * 0.18;
    phase += 0.045 + energy * 0.12;
    c2d.clearRect(0, 0, w, h);
    const mid = h / 2;
    const grad = c2d.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, 'rgba(154, 210, 248,0.15)');
    grad.addColorStop(0.5, 'rgba(232,215,170,0.95)');
    grad.addColorStop(1, 'rgba(154, 210, 248,0.15)');
    c2d.strokeStyle = grad;
    c2d.lineWidth = 1.25;
    c2d.beginPath();
    const amp = reduce.matches ? 0 : Math.min(1, energy * 2.2) * (h * 0.44);
    for (let x = 0; x <= w; x += 3) {
      const u = x / w;
      const env = Math.sin(Math.PI * u); // quieta en los extremos, como el horizonte
      const bi = Math.min(bands.length - 1, Math.floor(u * bands.length));
      const y =
        mid +
        env *
          amp *
          (0.55 * Math.sin(u * 9 + phase) * (0.6 + bands[bi]) + 0.3 * Math.sin(u * 17 - phase * 1.4) + 0.15 * Math.sin(u * 31 + phase * 0.7));
      if (x === 0) c2d.moveTo(x, y);
      else c2d.lineTo(x, y);
    }
    c2d.stroke();
    raf = requestAnimationFrame(frame);
  };
  const ro = new ResizeObserver(size);
  ro.observe(canvas);
  size();
  return {
    start() {
      if (!raf) raf = requestAnimationFrame(frame);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/* ------------------------------------------------------------------ */
/* Wake Lock: si el iPhone se bloquea, la sesión se cae.                */
/* ------------------------------------------------------------------ */

export function createWakeLock() {
  let lock = null;
  let wanted = false;
  const acquire = async () => {
    if (!wanted || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
    try {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener?.('release', () => (lock = null));
    } catch {}
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wanted && !lock) acquire();
  });
  return {
    on() {
      wanted = true;
      acquire();
    },
    off() {
      wanted = false;
      lock?.release?.().catch(() => {});
      lock = null;
    },
  };
}
