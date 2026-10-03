import type { APIRoute } from 'astro';

// On-demand: entrega una signed URL de ElevenLabs para el agente privado.
// Dos agentes (r6): ?lang=es|en elige ELEVENLABS_AGENT_ID_ES / ELEVENLABS_AGENT_ID_EN; si no existe, el de siempre.
// Sin ELEVENLABS_API_KEY y ELEVENLABS_AGENT_ID responde { mode: "no-agent" }
// y la sala se queda en recorrido táctil + recorrido guiado de demostración.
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

export const GET: APIRoute = async ({ url }) => {
  const apiKey = env('ELEVENLABS_API_KEY');
  const lang = url.searchParams.get('lang') === 'es' ? 'ES' : url.searchParams.get('lang') === 'en' ? 'EN' : null;
  const agentId = (lang && env(`ELEVENLABS_AGENT_ID_${lang}`)) || env('ELEVENLABS_AGENT_ID');
  if (!apiKey || !agentId) return json({ mode: 'no-agent' });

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
