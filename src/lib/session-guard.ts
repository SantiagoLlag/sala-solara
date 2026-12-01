// Request checks for /api/session (pure, no I/O except verifyTurnstile, which takes its fetch as a parameter).
//
// What they stop: other sites and casual scripts pulling signed URLs from a visitor's browser, and GET requests from
// crawlers, link previews or plain URL sharing. What they do not stop: a script that forges the headers. Against that,
// the room relies on Turnstile (TURNSTILE_SECRET_KEY), the Vercel Firewall rate limit and the agent's call limits
// (agent/deploy.py). See README, "Session endpoint".

export type SessionCheck = { ok: true } | { ok: false; status: number; error: string };
export type SessionBody = { lang: 'ES' | 'EN' | null; token: string | null };

const MAX_BODY = 4096;

/** Comma-separated list of extra allowed origins (SESSION_ALLOWED_ORIGINS), normalized; invalid entries are dropped. */
export function parseOrigins(value: string | undefined): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const part of value.split(',')) {
    const v = part.trim();
    if (!v) continue;
    try {
      const u = new URL(v);
      if (u.protocol === 'https:' || u.protocol === 'http:') out.push(u.origin);
    } catch {}
  }
  return out;
}

/** POST only, same origin only, JSON only. The site's own origin is taken from the request URL. */
export function checkSessionRequest(
  req: { method: string; url: string; headers: Headers },
  extraOrigins: string[] = [],
): SessionCheck {
  if (req.method !== 'POST') return { ok: false, status: 405, error: 'method not allowed' };
  // Browsers that send Sec-Fetch-Site (all current ones) say exactly where the request comes from.
  const site = req.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return { ok: false, status: 403, error: 'cross-site request' };
  // Browsers always send Origin on a POST from fetch(); a missing one is not a browser on this site.
  const origin = req.headers.get('origin');
  const allowed = new Set([new URL(req.url).origin, ...extraOrigins]);
  if (!origin || !allowed.has(origin)) return { ok: false, status: 403, error: 'origin not allowed' };
  // application/json forces a CORS preflight for any cross-origin browser request, which this route never answers.
  const type = (req.headers.get('content-type') || '').toLowerCase();
  if (!type.startsWith('application/json')) return { ok: false, status: 415, error: 'unsupported media type' };
  return { ok: true };
}

/** Body: { "lang": "es" | "en", "token"?: Turnstile token }. Returns null if it is not valid JSON or too large. */
export function parseSessionBody(raw: string): SessionBody | null {
  if (raw.length > MAX_BODY) return null;
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const lang = b.lang === 'es' ? 'ES' : b.lang === 'en' ? 'EN' : null;
  const token = typeof b.token === 'string' && b.token.length > 0 && b.token.length <= 2048 ? b.token : null;
  return { lang, token };
}

/** Cloudflare Turnstile server-side check. Any failure (network, bad answer) counts as not verified. */
export async function verifyTurnstile(
  secret: string,
  token: string | null,
  remoteIp: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!token) return false;
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (remoteIp) form.set('remoteip', remoteIp);
    const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
