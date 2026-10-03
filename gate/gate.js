// Puerta con clave (Vercel Build Output API: middleware edge que corre ANTES de páginas y archivos estáticos).
// Sin la cookie válida solo se ve una landing neutra que pide la clave. Las rutas que llamará ElevenLabs en la fase 2
// (/api/llm*, /api/elevenlabs/post-call) quedan fuera porque se autentican con su propio secreto. Se inyecta con scripts/add-gate.mjs.
const COOKIE = 'vp_auth';
const env = (k) => { const v = (globalThis.process && process.env && process.env[k]) || ''; return v.trim() || undefined; };
async function token(secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('sala-solara:v1'));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const sameString = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
const next = () => new Response(null, { headers: { 'x-middleware-next': '1' } });
const landing = (error = false, status = 200) =>
  new Response(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><title>Vista privada</title>
<style>
:root{--bg:#0b1f33;--fg:#f4f1ea;--muted:#9ea8b3;--line:#2a4560;--accent:#c9b27c}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif;display:grid;place-items:center;padding:24px}
main{width:100%;max-width:340px;text-align:center}
.rule{width:48px;height:1px;background:linear-gradient(90deg,#a8904f,#e8d7aa 30%,#c9b27c 60%,#7a6536 80%,#c9b27c);margin:0 auto 28px}
h1{font:400 26px/1.2 Georgia,"Times New Roman",serif;letter-spacing:.02em;margin:0 0 8px}
p{color:var(--muted);margin:0 0 28px;font-size:15px}
input{width:100%;height:52px;border:1px solid var(--line);background:transparent;color:var(--fg);border-radius:10px;padding:0 16px;font-size:17px;text-align:center;letter-spacing:.08em}
input:focus{outline:none;border-color:var(--accent)}
button{margin-top:12px;width:100%;height:52px;border:0;border-radius:10px;background:var(--fg);color:var(--bg);font-size:16px;font-weight:600;cursor:pointer}
.err{color:#ecc0b3;font-size:14px;margin:12px 0 0;min-height:20px}
</style></head><body><main>
<div class="rule"></div><h1>Vista privada</h1><p>Ingrese la clave de acceso.</p>
<form method="post" action="/__acceso" autocomplete="off">
<input type="password" name="clave" aria-label="Clave de acceso" autofocus required>
<button type="submit">Entrar</button>
<p class="err" role="alert">${error ? 'Clave incorrecta.' : ''}</p>
</form></main></body></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } },
  );


export default async function middleware(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/llm/') || url.pathname.startsWith('/api/llm-next/') || url.pathname === '/api/elevenlabs/post-call') return next();
  const password = env('SALA_PASSWORD');
  const secret = env('SALA_COOKIE_SECRET');
  // Sin SALA_PASSWORD la sala queda abierta (2 oct 2026: Santiago quitó la clave de las tres salas). Para volver a
  // cerrarla basta con poner SALA_PASSWORD en Vercel y publicar.
  if (!password) return next();
  if (!secret) return new Response('Sitio no configurado.', { status: 503 });
  const expected = await token(secret);
  if (url.pathname === '/__acceso' && request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    const given = String((form && form.get('clave')) || '');
    if (!sameString(given, password)) { await new Promise((r) => setTimeout(r, 800)); return landing(true, 401); }
    return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `${COOKIE}=${expected}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, 'cache-control': 'no-store' } });
  }
  const cookie = request.headers.get('cookie') || '';
  const got = (cookie.split(/;\s*/).find((c) => c.startsWith(COOKIE + '=')) || '').slice(COOKIE.length + 1);
  if (got && sameString(got, expected)) return next();
  return (request.headers.get('accept') || '').includes('text/html') ? landing() : new Response('No autorizado.', { status: 401 });
}
