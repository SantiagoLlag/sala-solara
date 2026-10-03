// Brief interno para el equipo, generado del log de eventos de la sala.
// En la vista privada se muestra como "Vista interna del equipo". Sus datos crudos (facts) y los pendientes viajan con
// el formulario de contacto a /api/lead cuando el canal está encendido (LEAD_ENABLED).
import { t, esc, fmtUsd, fmtNum } from './i18n.js';

const mmss = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const mask = (v) => {
  const s = String(v || '');
  if (s.includes('@')) {
    const [u, d] = s.split('@');
    return `${u.slice(0, 2)}•••@${d}`;
  }
  const digits = s.replace(/\D/g, '');
  return digits.length > 4 ? `•••• ${digits.slice(-4)}` : '••••';
};

const TOPIC_PATTERNS = [
  { id: 'hoa', re: /\b(hoa|mantenimiento|maintenance|cuotas?|dues|fees?)\b/i },
  { id: 'rental', re: /\b(renta|rentar|rent(al|ing)?|airbnb|vrbo)\b/i },
  { id: 'visit', re: /\b(visita|visitar|verlo|showing|visit|see it|tour)\b/i },
  { id: 'financing', re: /\b(financiamiento|financing|hipoteca|mortgage|cr[eé]dito|loan)\b/i },
  { id: 'offer', re: /\b(oferta|ofertas|offer|offers|negociar|negotiat\w*|descuento|discount|rebaja)\b/i },
  { id: 'condition', re: /\b(estado|condici[oó]n|condition|reparaci[oó]n|repairs?|grietas?|cracks?|pintura|paint)\b/i },
  { id: 'construction', re: /\b(terminad[oa]|construcci[oó]n|entrega|obra|finished|completed|construction|delivery)\b/i },
  { id: 'models', re: /\b(cardón|cardon|torote|biznaga|otros? modelos?|other models?|4 rec|four[- ]bedroom|4[- ]bedroom)\b/i },
  { id: 'pets', re: /\b(mascotas?|perros?|gatos?|pets?|dogs?|cats?)\b/i },
];

// Campo de show_specs → etiqueta de la ficha técnica (i18n specs.*).
const SPEC_LABEL = {
  price: 'price', areas: 'areas', terraces: 'terraces', lot: 'lot', rooms: 'bedrooms', level: 'level', view: 'view', parking: 'parking',
  financing: 'financing', features: 'features', appliances: 'appliances', climate: 'climate', delivery: 'delivery', pets: 'pets',
  amenities: 'amenities', costs: 'costs', utilities: 'services', title: 'titleDeed', showing: 'showing',
};

const TXT = {
  es: {
    duration: 'Duración',
    mode: 'Modo',
    modes: { voice: 'Conversación por voz', text: 'Conversación por texto', browse: 'Solo mirar', demo: 'Recorrido guiado de demostración' },
    language: 'Idioma',
    langs: { es: 'Español', en: 'Inglés' },
    scenes: 'Escenas vistas',
    units: 'Residencias que abrió',
    photos: 'Fotos ampliadas',
    specs: 'Datos que pidió',
    amenities: 'Amenidades',
    places: 'Lugares del mapa',
    contact: 'Contacto',
    none: '—',
    noContact: 'No dejó datos de contacto.',
    contactLine: (c, L) =>
      `${esc(c.name)} · ${esc(L.contact.channels[c.channel] || c.channel)} (${esc(mask(c.value))}) · ${esc(L.contact.reasons[c.reason] || c.reason)} · ${esc(L.contact.windows[c.window] || '')}`,
    rule: 'Regla "el usuario gana"',
    ruleLine: (n) => (n ? `${n} vez/veces la vista esperó a que el cliente terminara de explorar.` : 'No se activó.'),
    timeline: 'Recorrido',
    pending: 'Pendiente para el asesor',
    topics: {
      hoa: (X) => `Preguntó por mantenimiento: ${fmtNum(X.common.hoa.amount, 'es', 0)} al mes según el MLS, sin moneda; confirmar moneda y qué cubre.`,
      rental: () => 'Preguntó por renta: revisar el reglamento del condominio antes de responder; no proyectar ingresos.',
      visit: () => 'Quiere verlo: coordinar cita (solo con cita y con asesor).',
      financing: () => 'Preguntó por financiamiento: hay financiamiento del desarrollador en 3 unidades y esquemas con descuento por enganche (Private Remarks); confirmar vigencia antes de ofrecer.',
      offer: () => 'Habló de precio u oferta: lo lleva un asesor; no se dio ningún margen.',
      condition: () => 'Preguntó por el estado de la unidad: lo comenta un asesor.',
      construction: () => 'Preguntó por avance de obra o entrega: las 6 unidades del MLS están terminadas; el sitio de FH dice Torre A "etapa inicial". Confirmar con FH.',
      models: () => 'Preguntó por modelos fuera del MLS (Cardón, Torote, etc.): pedir disponibilidad y precio vigente a FH.',
      pets: () => 'Preguntó por mascotas: el MLS dice que se permiten; confirmar reglamento.',
    },
    notes: {
      rental_policy: 'Reglas de renta del condominio.',
      hoa_fees: 'Cuota de mantenimiento vigente.',
      condition: 'Estado de la unidad.',
      offer: 'Oferta o precio.',
      financing: 'Financiamiento.',
      payment_plans: 'Planes de pago y descuentos vigentes.',
      other_models: 'Otros modelos y disponibilidad.',
      construction: 'Avance de obra y entrega.',
      pets: 'Mascotas.',
      parking: 'Estacionamiento.',
      closing_costs: 'Costos de cierre.',
      showing: 'Agendar visita.',
      other: 'Otro tema.',
    },
    next: 'Siguiente paso',
    nextContact: (c, L) => `Contactar por ${L.contact.channels[c.channel] || c.channel}: ${L.contact.reasons[c.reason] || c.reason}.`,
    nextNone: 'Sin datos de contacto: si regresa, retomar desde lo que vio.',
    draft: 'Borrador para el asesor (editar antes de enviar)',
    draftText: (c) =>
      `Hola${c?.name ? `, ${c.name.split(' ')[0]}` : ''}. Le escribo de Ronival Real Estate sobre Solara del Mar. ¿Le parece si coordinamos una visita a las residencias que vio y resolvemos sus dudas?`,
    headlineParts: ({ dur, mode, lang, topScene, contact }, L) =>
      [
        `Sesión de ${dur} · ${mode} · ${lang}.`,
        topScene ? `Más tiempo en ${topScene}.` : '',
        contact ? `Pidió que un asesor le contacte por ${L.contact.channels[contact.channel] || contact.channel}.` : 'No dejó datos de contacto.',
      ]
        .filter(Boolean)
        .join(' '),
  },
  en: {
    duration: 'Duration',
    mode: 'Mode',
    modes: { voice: 'Voice conversation', text: 'Text conversation', browse: 'Just browse', demo: 'Guided demonstration tour' },
    language: 'Language',
    langs: { es: 'Spanish', en: 'English' },
    scenes: 'Scenes viewed',
    units: 'Residences opened',
    photos: 'Photos enlarged',
    specs: 'Facts requested',
    amenities: 'Amenities',
    places: 'Map places',
    contact: 'Contact',
    none: '—',
    noContact: 'No contact details left.',
    contactLine: (c, L) =>
      `${esc(c.name)} · ${esc(L.contact.channels[c.channel] || c.channel)} (${esc(mask(c.value))}) · ${esc(L.contact.reasons[c.reason] || c.reason)} · ${esc(L.contact.windows[c.window] || '')}`,
    rule: '"User wins" rule',
    ruleLine: (n) => (n ? `The view waited ${n} time(s) for the client to finish exploring.` : 'Not triggered.'),
    timeline: 'Path through the salon',
    pending: 'For the advisor',
    topics: {
      hoa: (X) => `Asked about HOA dues: ${fmtNum(X.common.hoa.amount, 'en', 0)} per month per the MLS, no currency given; confirm currency and coverage.`,
      rental: () => 'Asked about renting: check the condominium rules before answering; no income projections.',
      visit: () => 'Wants to see it: arrange a showing (by appointment, with an advisor).',
      financing: () => 'Asked about financing: developer financing on 3 units and down-payment discounts (Private Remarks); confirm they are current before offering.',
      offer: () => 'Talked about price or an offer: an advisor handles it; no margin was given.',
      condition: () => "Asked about the unit's condition: an advisor discusses it.",
      construction: () => 'Asked about construction or delivery: the 6 MLS units are completed; the FH site says Tower A is at an early stage. Confirm with FH.',
      models: () => 'Asked about models not on the MLS (Cardón, Torote, etc.): ask FH for availability and current price.',
      pets: () => 'Asked about pets: the MLS says they are allowed; confirm the rules.',
    },
    notes: {
      rental_policy: 'Condominium rental rules.',
      hoa_fees: 'Current HOA dues.',
      condition: 'Unit condition.',
      offer: 'Offer or price.',
      financing: 'Financing.',
      payment_plans: 'Current payment plans and discounts.',
      other_models: 'Other models and availability.',
      construction: 'Construction and delivery.',
      pets: 'Pets.',
      parking: 'Parking.',
      closing_costs: 'Closing costs.',
      showing: 'Arrange a showing.',
      other: 'Other topic.',
    },
    next: 'Next step',
    nextContact: (c, L) => `Contact by ${L.contact.channels[c.channel] || c.channel}: ${L.contact.reasons[c.reason] || c.reason}.`,
    nextNone: 'No contact details: if they return, pick up from what they viewed.',
    draft: 'Draft for the advisor (edit before sending)',
    draftText: (c) =>
      `Hello${c?.name ? ` ${c.name.split(' ')[0]}` : ''}, this is Ronival Real Estate, writing about Solara del Mar. Shall we arrange a showing of the residences you looked at and go over any questions?`,
    headlineParts: ({ dur, mode, lang, topScene, contact }, L) =>
      [
        `${dur} session · ${mode} · ${lang}.`,
        topScene ? `Most time in ${topScene}.` : '',
        contact ? `Asked for an advisor to contact them by ${L.contact.channels[contact.channel] || contact.channel}.` : 'No contact details left.',
      ]
        .filter(Boolean)
        .join(' '),
  },
};

/**
 * @param {Array} log     eventos { t, type, ...data } (t en ms desde el inicio de la sesión)
 * @param {object} state  estado de la sala (contact, lang…)
 * @param {object} D      datos de la sala { listing, complex, media }
 * @param {'es'|'en'} lang idioma de la vista
 */
export function buildBrief(log, state, D, lang) {
  const K = TXT[lang] || TXT.en;
  const L = t(lang);
  const X = D.listing;
  const tx = (o) => (o ? o[lang] ?? o.en : '');
  const start = log.find((e) => e.type === 'start');
  const end = [...log].reverse().find((e) => e.type === 'end') || log[log.length - 1] || { t: 0 };
  const t0 = start ? start.t : 0;
  const dur = mmss(end.t - t0);

  // Tiempo por escena
  const sceneEvents = log.filter((e) => e.type === 'scene');
  const dwell = new Map();
  const timeline = [];
  sceneEvents.forEach((e, i) => {
    const next = sceneEvents[i + 1]?.t ?? end.t;
    dwell.set(e.id, (dwell.get(e.id) || 0) + (next - e.t));
    timeline.push({ at: mmss(e.t - t0), label: L.chapters[e.id] || e.id, source: e.source });
  });
  const ranked = [...dwell.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  const topScene = top ? `${L.chapters[top[0]] || top[0]} (${mmss(top[1])})` : '';

  const uniq = (type, key) => [...new Set(log.filter((e) => e.type === type && e[key]).map((e) => e[key]))];
  const photos = uniq('lightbox', 'id');
  const specs = uniq('specs', 'field');
  const amenities = uniq('amenity', 'id');
  const places = uniq('place', 'id');
  const units = uniq('unit', 'id');
  const unitLabel = (id) => {
    const u = X.units.find((x) => x.id === id);
    return u ? `${tx(u.short)} (MLS ${u.id}, ${fmtUsd(u.price.usd, lang)})` : id;
  };
  const deferred = log.filter((e) => e.type === 'tool_deferred').length;
  const contact = state.contact && state.contact.result === 'submitted' ? state.contact : null;
  const modes = [...new Set(log.filter((e) => e.type === 'mode').map((e) => e.mode))];
  const modeText = modes.map((m) => K.modes[m] || m).join(' → ') || K.none;
  const photoLabel = (id) => D.media.items.find((m) => m.id === id)?.label?.[lang] || id;
  const amenityLabel = (id) => tx(D.complex.amenities.find((a) => a.id === id)?.label) || id;
  const placeLabel = (id) => tx(D.complex.location.places.find((p) => p.id === id)?.label) || id;
  const specLabel = (f) => L.specs[SPEC_LABEL[f]] || f;

  // Pendientes: temas detectados en lo que escribió o dijo el cliente y notas que dejó la concierge.
  const userText = log
    .filter((e) => e.type === 'user_msg')
    .map((e) => e.text)
    .join(' \n ');
  const topics = TOPIC_PATTERNS.filter((tp) => tp.re.test(userText)).map((tp) => tp.id);
  const notes = [...new Set(log.filter((e) => e.type === 'advisor_note').map((e) => e.topic))];
  const pending = [...topics.map((id) => K.topics[id](X)), ...notes.map((id) => K.notes[id] || id)];

  // Datos crudos para /api/lead: sin texto del cliente, solo ids, conteos y temas detectados.
  const facts = {
    durationSec: Math.max(0, Math.round((end.t - t0) / 1000)),
    mode: modes,
    language: [...new Set(log.filter((e) => e.type === 'lang' || e.type === 'start').map((e) => e.lang))].filter((l) => l === 'es' || l === 'en'),
    topScene: top ? top[0] : null,
    scenes: ranked.map(([id]) => id),
    photos,
    specs,
    amenities,
    places,
    units,
    topics,
    notes,
  };
  const headline = K.headlineParts({ dur, mode: modeText, lang: K.langs[start?.lang || lang], topScene, contact }, L);

  return {
    headline,
    rows: [
      [K.duration, dur],
      [K.mode, modeText],
      [K.language, [...new Set(log.filter((e) => e.type === 'lang' || e.type === 'start').map((e) => K.langs[e.lang]))].join(' → ')],
      [K.scenes, ranked.length ? ranked.map(([id, ms]) => `${L.chapters[id] || id} (${mmss(ms)})`).join(', ') : K.none],
      [K.units, units.length ? units.map(unitLabel).join(', ') : K.none],
      [K.specs, specs.length ? specs.map(specLabel).join(', ') : K.none],
      [K.photos, photos.length ? photos.map(photoLabel).join(', ') : K.none],
      [K.amenities, amenities.length ? amenities.map(amenityLabel).join(', ') : K.none],
      [K.places, places.length ? places.map(placeLabel).join(', ') : K.none],
      [K.rule, K.ruleLine(deferred)],
    ],
    contactHtml: contact ? K.contactLine(contact, L) : esc(K.noContact),
    contactLabel: K.contact,
    timelineLabel: K.timeline,
    timeline,
    pendingLabel: K.pending,
    pending,
    nextLabel: K.next,
    next: contact ? K.nextContact(contact, L) : K.nextNone,
    draftLabel: K.draft,
    draft: K.draftText(contact),
    facts,
  };
}

export function renderBrief(b) {
  return `<p class="memo__headline">${esc(b.headline)}</p>
    <dl>${b.rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
      <dt>${esc(b.contactLabel)}</dt><dd>${b.contactHtml}</dd></dl>
    <h3>${esc(b.pendingLabel)}</h3>
    ${b.pending.length ? `<ul>${b.pending.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '<p>—</p>'}
    <h3>${esc(b.nextLabel)}</h3><p>${esc(b.next)}</p>
    <h3>${esc(b.draftLabel)}</h3><blockquote>${esc(b.draft)}</blockquote>
    <h3>${esc(b.timelineLabel)}</h3>
    <ol class="timeline">${b.timeline.map((x) => `<li><time>${esc(x.at)}</time><span>${esc(x.label)}</span></li>`).join('')}</ol>`;
}
