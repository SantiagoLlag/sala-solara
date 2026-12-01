import type { APIRoute } from 'astro';
import { checkSessionRequest, parseOrigins, parseSessionBody, verifyTurnstile } from '../../lib/session-guard';

// On-demand: entrega una signed URL de ElevenLabs para el agente privado.
// Dos agentes (r6): "lang": "es"|"en" (cuerpo JSON) elige ELEVENLABS_AGENT_ID_ES / ELEVENLABS_AGENT_ID_EN; si no existe, el de siempre.
// Sin ELEVENLABS_API_KEY y ELEVENLABS_AGENT_ID responde { mode: "no-agent" }
// y la sala se queda en recorrido táctil + recorrido guiado de demostración.
// Hardening: POST only, same origin only (src/lib/session-guard.ts); the room asks for a URL only when the visitor
// presses Talk. With TURNSTILE_SECRET_KEY set, a valid Cloudflare Turnstile token is also required.
export const prerender = false;

const env = (key: string): string | undefined => {
  // Solo process.env: import.meta.env haría que Vite hornee los secretos del .env en el paquete del servidor.
  const value = process.env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  const check = checkSessionRequest(request, parseOrigins(env('SESSION_ALLOWED_ORIGINS')));
  if (!check.ok) return json({ mode: 'error', error: check.error }, check.status);
  const body = parseSessionBody(await request.text().catch(() => ''));
  if (!body) return json({ mode: 'error', error: 'invalid body' }, 400);

  const apiKey = env('ELEVENLABS_API_KEY');
  const agentId = (body.lang && env(`ELEVENLABS_AGENT_ID_${body.lang}`)) || env('ELEVENLABS_AGENT_ID');
  if (!apiKey || !agentId) return json({ mode: 'no-agent' });

  const turnstileSecret = env('TURNSTILE_SECRET_KEY');
  if (turnstileSecret && !(await verifyTurnstile(turnstileSecret, body.token, clientAddress))) {
    return json({ mode: 'error', error: 'bot check failed' }, 403);
  }

  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { 'xi-api-key': apiKey } },
    );
    if (!res.ok) {
      console.error('[sala] get-signed-url failed:', res.status);
      return json({ mode: 'error', status: res.status }, 502);
    }
    const data = (await res.json()) as { signed_url?: string };
    if (!data.signed_url) return json({ mode: 'error' }, 502);
    return json({ mode: 'agent', signedUrl: data.signed_url });
  } catch (err) {
    console.error('[sala] get-signed-url error:', err);
    return json({ mode: 'error' }, 502);
  }
};

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ mode: 'error', error: 'method not allowed' }), {
    status: 405,
    headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST', 'Cache-Control': 'no-store' },
  });
