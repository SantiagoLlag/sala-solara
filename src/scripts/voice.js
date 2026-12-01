// Wrapper de ElevenLabs + onda dorada y Wake Lock. Sin cama sonora: los videos del listing no traen audio.
// Modo con agente: /api/session → signed URL (agente privado) o PUBLIC_ELEVENLABS_AGENT_ID.
// Modo sin agente: startVoice lanza { reason: 'no-agent' } y la sala ofrece el recorrido guiado.
import { SEND_LANGUAGE_OVERRIDE } from '../config.js';

const PUBLIC_AGENT_ID = (import.meta.env.PUBLIC_ELEVENLABS_AGENT_ID || '').trim();

const fail = (reason, cause) => Object.assign(new Error(reason), { reason, cause });

// The signed URL is requested only when the visitor starts a conversation (voice or typed), never on page load or on
// a timer: each URL opens a billed voice/LLM session, so the endpoint should not hand one to every page view.
async function fetchSession(lang) {
  try {
    const token = TURNSTILE_SITE_KEY ? await turnstileToken().catch(() => null) : null;
    const body = { lang: lang === 'es' || lang === 'en' ? lang : undefined, token: token || undefined };
    const res = await fetch('/api/session', {
      method: 'POST',
      cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return { mode: 'no-agent' };
    return await res.json();
  } catch {
    return { mode: 'no-agent' };
  }
}

// Optional bot check (Cloudflare Turnstile). Only with PUBLIC_TURNSTILE_SITE_KEY at build time; the server checks the
// token when TURNSTILE_SECRET_KEY is set. The widget stays invisible unless Cloudflare needs the visitor to click.
const TURNSTILE_SITE_KEY = (import.meta.env.PUBLIC_TURNSTILE_SITE_KEY || '').trim();
let turnstileScript = null;
function loadTurnstile() {
  turnstileScript ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')));
    s.onerror = () => {
      turnstileScript = null;
      reject(new Error('turnstile'));
    };
    document.head.appendChild(s);
  });
  return turnstileScript;
}
async function turnstileToken() {
  const ts = await loadTurnstile();
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999';
  document.body.appendChild(box);
  let id;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('turnstile timeout')), 30000);
      const done = (fn) => (v) => {
        clearTimeout(timer);
        fn(v);
      };
      id = ts.render(box, {
        sitekey: TURNSTILE_SITE_KEY,
        appearance: 'interaction-only',
        callback: done(resolve),
        'error-callback': done(() => reject(new Error('turnstile error'))),
        'expired-callback': done(() => reject(new Error('turnstile expired'))),
      });
    });
  } finally {
    try {
      if (id !== undefined) ts.remove(id);
    } catch {}
    box.remove();
  }
}

/** ¿Navegador dentro de una app (WhatsApp, Instagram, Facebook)? El micrófono suele fallar ahí. */
export const isInAppBrowser = () => /(Instagram|FBAN|FBAV|WhatsApp|Line\/|GSA\/)/i.test(navigator.userAgent || '');

/**
 * Inicia la conversación. Lanza Error con .reason: 'no-agent' | 'mic-denied' | 'connect-failed'.
 */
export async function startVoice({ lang, clientTools, textOnly = false, onMessage, onMode, onStatus, onDisconnect, onUnhandledTool }) {
  // The SDK download runs in parallel with the session request, so asking on click adds little delay.
  import('@elevenlabs/client').catch(() => {});
  const session = await fetchSession(lang);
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
