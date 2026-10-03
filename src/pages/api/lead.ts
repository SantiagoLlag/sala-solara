import type { APIRoute } from 'astro';
import { waitUntil } from '@vercel/functions';
import { notifyLead, validateLead, type Lead } from '../../lib/lead';

// On-demand: la sala manda aquí el formulario de contacto (solo con LEAD_ENABLED en src/config.js). Responde 202 de
// inmediato y el correo al equipo (src/lib/lead.ts) sigue en segundo plano con waitUntil.
// Queda detrás de la puerta con clave (gate/gate.js).
export const prerender = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });

// Un mismo cliente no dispara dos avisos en 10 minutos (doble toque, reintento). En memoria de la instancia.
const DEDUPE_MS = 10 * 60 * 1000;
const seen = new Map<string, number>();
function isDuplicate(lead: Lead): boolean {
  const now = Date.now();
  for (const [k, at] of seen) if (now - at > DEDUPE_MS) seen.delete(k);
  const value = lead.channel === 'email' ? lead.value.toLowerCase() : lead.value.replace(/\D/g, '');
  const key = `${lead.conversationId ?? '-'}|${value}`;
  if (seen.has(key)) return true;
  seen.set(key, now);
  return false;
}

export const POST: APIRoute = async ({ request }) => {
  const raw = await request.text().catch(() => '');
  if (raw.length > 16_000) return json({ ok: false, error: 'body too large' }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'invalid JSON' }, 400);
  }
  const lead = validateLead(body);
  if (typeof lead === 'string') {
    console.log('[lead] rechazado', JSON.stringify({ error: lead }));
    return json({ ok: false, error: lead }, 400);
  }
  if (isDuplicate(lead)) {
    console.log('[lead] duplicado', JSON.stringify({ conversation_id: lead.conversationId ?? null }));
    return json({ ok: true }, 202);
  }
  console.log('[lead] recibido', JSON.stringify({ channel: lead.channel, reason: lead.reason ?? null, lang: lead.lang, conversation_id: lead.conversationId ?? null }));
  waitUntil(notifyLead(lead).then((s) => console.log('[lead] resumen', JSON.stringify(s))));
  return json({ ok: true }, 202);
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ ok: false, error: 'method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST', 'Cache-Control': 'no-store' },
  });
