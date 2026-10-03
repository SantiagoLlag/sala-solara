// Aviso al equipo cuando un cliente deja sus datos en la sala: un correo con el formulario y el brief de la sala.
// Solo se enciende con sus variables (process.env); sin ellas se omite con una línea en el log.
// En los logs van ids, conteos y estados: nunca secretos ni datos del cliente.
//
// Variables: LEAD_EMAILS (destinatarios separados por coma), SMTP_USER, SMTP_PASS (contraseña de aplicación),
// SMTP_HOST (opcional, por defecto smtp.gmail.com).

const env = (key: string): string | undefined => {
  const value = process.env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

/** Resumen compacto que manda la sala (sale de buildBrief en src/scripts/brief.js, en español). */
export type SalaBrief = {
  durationSec?: number;
  mode?: string[];
  language?: Array<'es' | 'en'>;
  topScene?: string | null;
  scenes?: string[];
  photos?: string[];
  specs?: string[];
  amenities?: string[];
  places?: string[];
  topics?: string[];
  notes?: string[];
  pending?: string[];
};

export type Lead = {
  name: string;
  channel: 'whatsapp' | 'call' | 'email';
  value: string;
  window?: string;
  reason?: string;
  lang: 'es' | 'en';
  conversationId?: string | null;
  brief?: SalaBrief;
};

const MAX = 200;
const CHANNELS = ['whatsapp', 'call', 'email'] as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONV_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// Una sola línea: un salto de línea en el nombre no puede fabricar renglones en el aviso.
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const optStr = (v: unknown): string | undefined | false => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || v.length > MAX) return false;
  return oneLine(v) || undefined;
};
const strs = (v: unknown, items = 20) =>
  Array.isArray(v) ? (v.filter((s) => typeof s === 'string' && s.trim() && s.length <= MAX) as string[]).map(oneLine).slice(0, items) : undefined;

/** El brief lo arma el código de la sala, no el cliente: lo que no cuadra se descarta sin rechazar el aviso. */
function sanitizeBrief(b: Record<string, unknown>): SalaBrief {
  const out: SalaBrief = {};
  if (typeof b.durationSec === 'number' && Number.isFinite(b.durationSec) && b.durationSec >= 0) out.durationSec = Math.min(Math.round(b.durationSec), 86_400);
  if (Array.isArray(b.language)) {
    const l = [...new Set(b.language.filter((x) => x === 'es' || x === 'en'))] as Array<'es' | 'en'>;
    if (l.length) out.language = l;
  }
  const topScene = optStr(b.topScene);
  if (topScene) out.topScene = topScene;
  for (const k of ['mode', 'scenes', 'photos', 'specs', 'amenities', 'places', 'topics', 'notes', 'pending'] as const) {
    const v = strs(b[k]);
    if (v?.length) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

/** Valida el cuerpo de /api/lead. Devuelve el Lead o un texto de error (sin datos del cliente). */
export function validateLead(body: unknown): Lead | string {
  if (!isObj(body)) return 'body must be a JSON object';
  const { name, channel, value, window, reason, lang, conversationId, brief } = body;
  if (typeof name !== 'string' || !name.trim()) return 'name is required';
  if (name.length > MAX) return 'name is too long';
  if (typeof channel !== 'string' || !(CHANNELS as readonly string[]).includes(channel)) return 'channel must be whatsapp, call or email';
  if (typeof value !== 'string' || !value.trim()) return 'value is required';
  if (value.length > MAX) return 'value is too long';
  const v = oneLine(value);
  if (channel === 'email') {
    if (!EMAIL_RE.test(v)) return 'value is not a valid email';
  } else {
    const digits = v.replace(/\D/g, '').length;
    if (digits < 10 || digits > 20 || !/^[+\d\s().-]+$/.test(v)) return 'value is not a valid phone number';
  }
  const w = optStr(window);
  if (w === false) return 'window must be a short string';
  const r = optStr(reason);
  if (r === false) return 'reason must be a short string';
  if (lang !== 'es' && lang !== 'en') return 'lang must be es or en';
  if (conversationId !== undefined && conversationId !== null && (typeof conversationId !== 'string' || !CONV_ID_RE.test(conversationId)))
    return 'conversationId is not valid';
  if (brief !== undefined && brief !== null && !isObj(brief)) return 'brief must be an object';

  const lead: Lead = { name: oneLine(name), channel: channel as Lead['channel'], value: v, lang };
  if (w) lead.window = w;
  if (r) lead.reason = r;
  lead.conversationId = (conversationId as string | null | undefined) ?? null;
  if (isObj(brief)) lead.brief = sanitizeBrief(brief);
  return lead;
}

const REASONS: Record<string, string> = {
  'private-visit': 'Agendar una visita',
  offer: 'Hablar de una oferta',
  call: 'Hablar con un asesor',
  other: 'Otra pregunta',
};
const WINDOWS: Record<string, string> = { soon: 'Este mes', months: 'En los próximos meses', later: 'Más adelante', unsure: 'Aún no lo sabe' };
const CHANNEL_NAMES: Record<Lead['channel'], string> = { whatsapp: 'WhatsApp', call: 'Llamada', email: 'Email' };

/** Líneas "Etiqueta: valor" del aviso (texto plano y tabla del HTML). */
export function leadLines(lead: Lead): Array<[string, string]> {
  const b = lead.brief ?? {};
  const rows: Array<[string, string]> = [
    ['Nombre', lead.name],
    ['Contacto', `${CHANNEL_NAMES[lead.channel]} · ${lead.value}`],
    ['Motivo', REASONS[lead.reason ?? ''] ?? lead.reason ?? '—'],
    ['Cuándo viene', WINDOWS[lead.window ?? ''] ?? '—'],
    ['Idioma de la sala', lead.lang === 'es' ? 'Español' : 'Inglés'],
  ];
  if (b.durationSec != null) rows.push(['Duración', `${Math.floor(b.durationSec / 60)}:${String(b.durationSec % 60).padStart(2, '0')}`]);
  if (b.scenes?.length) rows.push(['Escenas (más tiempo primero)', b.scenes.join(', ')]);
  if (b.specs?.length) rows.push(['Datos que pidió', b.specs.join(', ')]);
  if (b.photos?.length) rows.push(['Fotos ampliadas', b.photos.join(', ')]);
  if (b.pending?.length) rows.push(['Pendiente', b.pending.join(' | ')]);
  if (lead.conversationId) rows.push(['Conversación', lead.conversationId]);
  return rows;
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const errName = (e: unknown) => (e instanceof Error ? e.name : 'error');

/** Manda el aviso por correo a LEAD_EMAILS. Nunca lanza; devuelve un resumen para el log. */
export async function notifyLead(lead: Lead): Promise<{ id: string; email: string; ms: number }> {
  const t0 = Date.now();
  const id = crypto.randomUUID().slice(0, 8);
  const user = env('SMTP_USER');
  const pass = env('SMTP_PASS')?.replace(/\s/g, '');
  const to = (env('LEAD_EMAILS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => EMAIL_RE.test(s));
  if (!user || !pass || !to.length) {
    console.log('[lead]', id, 'correo omitido: falta', [!user && 'SMTP_USER', !pass && 'SMTP_PASS', !to.length && 'LEAD_EMAILS'].filter(Boolean).join(', '));
    return { id, email: 'skipped', ms: Date.now() - t0 };
  }
  const rows = leadLines(lead);
  const subject = `Nuevo prospecto · Solara del Mar · ${REASONS[lead.reason ?? ''] ?? 'Contacto'}`;
  const intro = 'Un cliente dejó sus datos en la sala privada de Solara del Mar.';
  const outro = "Aviso interno de Ronival Real Estate. Confirme los datos con el cliente.";
  try {
    const { createTransport } = await import('nodemailer');
    const tr = createTransport({
      host: env('SMTP_HOST') ?? 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    await tr.sendMail({
      from: { name: 'Sala Solara del Mar', address: user },
      to,
      subject,
      text: `${intro}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${outro}`,
      html: `<div style="font-family:Georgia,serif;font-size:15px;color:#111"><p>${escHtml(intro)}</p><table style="border-collapse:collapse">${rows
        .map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#666;vertical-align:top;white-space:nowrap">${escHtml(k)}</td><td style="padding:4px 0">${escHtml(v)}</td></tr>`)
        .join('')}</table><p style="color:#888;font-size:12px;margin-top:20px">${escHtml(outro)}</p></div>`,
    });
    return { id, email: `${to.length}/${to.length}`, ms: Date.now() - t0 };
  } catch (err) {
    // Solo el tipo de error: el texto de SMTP puede traer direcciones.
    console.error('[lead]', id, 'smtp', errName(err));
    return { id, email: 'error', ms: Date.now() - t0 };
  }
}
