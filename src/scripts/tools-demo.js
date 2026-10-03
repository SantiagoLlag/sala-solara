// Recorrido guiado de demostración (sin agente, sin audio).
// Llama a las MISMAS client tools que usará la concierge, con subtítulos ES/EN.
// El guion cumple las reglas del agente: tool antes de describir, cifras solo del MLS (leídas de los datos), sin margen de
// negociación ni descuentos, HOA sin moneda, sin nombre de asesor y cierre como invitación a una visita.
import { fmtNum, spokenUsd } from './i18n.js';
import { AGENT_NAME } from '../config.js';

const BRAND = "Ronival Real Estate";

const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
const upperFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const joinList = (arr, l) => (arr.length < 2 ? arr.join('') : `${arr.slice(0, -1).join(', ')} ${l === 'es' ? 'y' : 'and'} ${arr[arr.length - 1]}`);

export function buildScript(X, C) {
  const conc = {
    es: AGENT_NAME ? `${AGENT_NAME}, la concierge de inteligencia artificial de ${BRAND}` : `la concierge de inteligencia artificial de ${BRAND}`,
    en: AGENT_NAME ? `${AGENT_NAME}, the ${BRAND} AI concierge` : `the ${BRAND} AI concierge`,
  };
  const n = (v, l, d) => fmtNum(v, l, d);
  const U = (key) => X.units.find((u) => u.key === key);
  const minPrice = Math.min(...X.units.map((u) => u.price.usd));
  const count = (k) => X.units.filter((u) => u.kind === k).length;
  const kinds = {
    es: joinList([`${count('house')} casas`, `${count('penthouse')} penthouses`, `${count('condo')} condominio`].filter((s) => !/^0 /.test(s)), 'es'),
    en: joinList([`${count('house')} homes`, `${count('penthouse')} penthouses`, `${count('condo')} condominium`].filter((s) => !/^0 /.test(s)), 'en'),
  };
  const ph = U('ph-3br');
  const houses = X.units.filter((u) => u.kind === 'house');
  const lots = houses.map((u) => u.areas.lot.m2);
  const big = houses.find((u) => u.areas.lot.m2 === Math.max(...lots));
  const views = (u, l) => [u.views.primary, u.views.secondary].filter(Boolean).map((v) => lowerFirst(v[l]));
  const club = C.amenities.filter((a) => a.id !== 'elevator' && a.id !== 'security').slice(0, 6).map((a) => lowerFirst(a.label.es));
  const clubEn = C.amenities.filter((a) => a.id !== 'elevator' && a.id !== 'security').slice(0, 6).map((a) => lowerFirst(a.label.en));
  const loc = C.location;
  const hoa = X.common.hoa.amount;
  const financed = X.units.filter((u) => u.sellerFinancing).length;

  return [
    {
      call: ['show_scene', { scene: 'view' }],
      say: {
        es: `Solara del Mar, en ${loc.neighborhood}: ${lowerFirst(X.headline.type.es)}. Le habla ${conc.es}. ¿Lo busca como segunda casa, para vivir o como inversión?`,
        en: `Solara del Mar, in ${loc.neighborhood}: ${lowerFirst(X.headline.type.en)}. I'm ${conc.en}. Is this for a second home, to live in, or as an investment?`,
      },
    },
    { user: { es: 'Segunda casa. ¿Qué hay disponible?', en: 'A second home. What is available?' } },
    {
      call: ['show_scene', { scene: 'residences' }],
      say: {
        es: `Hoy hay ${X.units.length} residencias en el MLS: ${kinds.es}, desde ${spokenUsd(minPrice, 'es')}. Todas están terminadas.`,
        en: `There are ${X.units.length} residences on the MLS today: ${kinds.en}, from ${spokenUsd(minPrice, 'en')}. All of them are completed.`,
      },
    },
    { user: { es: 'Muéstreme el penthouse con vista al Arco.', en: 'Show me the penthouse facing the Arch.' } },
    {
      call: ['show_unit', { unit: 'ph-3br' }],
      say: {
        es: `${ph.name.es}: ${lowerFirst(ph.level.es)}. Son ${n(ph.areas.ac.m2, 'es', 0)} m² con aire acondicionado y ${n(ph.areas.terraces.m2, 'es', 0)} de terrazas, con vista ${joinList(views(ph, 'es').map((v) => v.replace(/^el /, 'al ')), 'es')}. ${upperFirst(spokenUsd(ph.price.usd, 'es'))}.`,
        en: `The ${lowerFirst(ph.name.en)}: ${lowerFirst(ph.level.en)}. About ${n(Math.round(ph.areas.ac.sqft), 'en')} square feet air-conditioned and about ${n(Math.round(ph.areas.terraces.sqft), 'en')} of terraces, facing ${joinList(views(ph, 'en'), 'en')}. ${upperFirst(spokenUsd(ph.price.usd, 'en'))}.`,
      },
    },
    { user: { es: '¿Y cómo se comparan las casas?', en: 'And how do the homes compare?' } },
    {
      call: ['show_specs', { unit: 'compare', field: 'areas' }],
      say: {
        es: `Aquí están las ${X.units.length} lado a lado. Las casas están en terrenos de ${n(Math.min(...lots), 'es', 0)} a ${n(Math.max(...lots), 'es', 0)} m²; la más grande es la ${big.name.es}.`,
        en: `Here are all ${X.units.length} side by side. The homes sit on lots of ${n(Math.min(...lots), 'en', 0)} to ${n(Math.max(...lots), 'en', 0)} square meters; the largest is ${big.name.en}.`,
      },
    },
    {
      call: ['show_amenity', { id: 'clubhouse' }],
      say: {
        es: `Las amenidades son de todo el desarrollo: ${joinList(club, 'es')}.`,
        en: `The amenities are shared across the development: ${joinList(clubEn, 'en')}.`,
      },
    },
    { user: { es: '¿Dónde queda exactamente?', en: 'Where exactly is it?' } },
    {
      call: ['show_location', {}],
      say: {
        es: `${loc.directions.es} ${loc.highlights[0].es}`,
        en: `${loc.directions.en} ${loc.highlights[0].en}`,
      },
    },
    { user: { es: '¿Cuánto se paga de mantenimiento?', en: 'What are the HOA dues?' } },
    {
      call: ['show_specs', { field: 'costs' }],
      say: {
        es: `El MLS indica ${n(hoa, 'es', 0)} al mes, pero no dice la moneda: un asesor se la confirma, junto con lo que incluye.`,
        en: `The MLS lists ${n(hoa, 'en', 0)} a month but doesn't state the currency: an advisor confirms it, along with what it covers.`,
      },
    },
    { user: { es: '¿Hay financiamiento?', en: 'Is there financing?' } },
    {
      call: ['show_scene', { scene: 'buying' }],
      say: {
        es: `Sí: ${financed} de las ${X.units.length} residencias tienen financiamiento directo del desarrollador. ${X.buying.payment.es.split('. ')[1] || ''}`,
        en: `Yes: ${financed} of the ${X.units.length} residences offer developer financing. ${X.buying.payment.en.split('. ')[1] || ''}`,
      },
    },
    {
      say: {
        es: `¿Le coordino una visita? ${X.common.showing.es}. Le abro una hoja breve: sus datos se escriben ahí, no hace falta dictarlos.`,
        en: `Shall I arrange a showing? ${X.common.showing.en}. I'll open a short form: you type your details there, no need to say them out loud.`,
      },
    },
    {
      call: ['show_contact_form', { reason: 'private-visit' }],
      after: {
        submitted: {
          es: `Gracias. Un asesor de ${BRAND} le contactará por el medio que eligió.`,
          en: `Thank you. A ${BRAND} advisor will contact you by the channel you chose.`,
        },
        dismissed: {
          es: 'Sin problema. La sala queda abierta: puede seguir explorando cuando quiera.',
          en: 'No problem. The salon stays open: keep exploring whenever you like.',
        },
      },
    },
  ];
}

const words = (s) => String(s).split(/\s+/).filter(Boolean).length;

/**
 * @param {object} p { X, C, tools, sala: { lang(), say(role, text), speaking(on), onDone(), onStep(i, n) } }
 */
export function createDemoTour({ X, C, tools, sala }) {
  const script = buildScript(X, C);
  let i = 0;
  let running = false;
  let paused = false;
  let skipFlag = false;
  let wake = null;

  const wait = (ms) =>
    new Promise((resolve) => {
      let left = ms;
      let last = performance.now();
      const tick = () => {
        if (!running) return resolve('stop');
        if (skipFlag) {
          skipFlag = false;
          return resolve('skip');
        }
        const now = performance.now();
        if (!paused) left -= now - last;
        last = now;
        if (left <= 0) return resolve('done');
        wake = setTimeout(tick, 80);
      };
      tick();
    });

  const holdFor = (text) => Math.max(3800, words(text) * 300);

  async function run() {
    while (running && i < script.length) {
      const step = script[i];
      const lang = sala.lang();
      sala.onStep?.(i, script.length);
      if (step.user) {
        const ms = sala.say('example', step.user[lang]);
        await wait(Math.max(2200, ms + 400));
      }
      if (step.call) {
        const [name, params] = step.call;
        const res = await tools[name](params);
        if (step.after) {
          const txt = step.after[res === 'submitted' ? 'submitted' : 'dismissed'][sala.lang()];
          sala.speaking(true);
          const ms = sala.say('agent', txt);
          await wait(Math.max(holdFor(txt), ms + 700));
          sala.speaking(false);
        }
      }
      if (step.say && running) {
        const txt = step.say[sala.lang()];
        sala.speaking(true);
        const ms = sala.say('agent', txt);
        await wait(Math.max(holdFor(txt), ms + 700));
        sala.speaking(false);
      }
      i += 1;
    }
    const finished = running;
    running = false;
    sala.speaking(false);
    if (finished) sala.onDone?.();
  }

  return {
    get running() {
      return running;
    },
    get paused() {
      return paused;
    },
    start() {
      if (running) return;
      i = 0;
      running = true;
      paused = false;
      run();
    },
    pause() {
      paused = true;
      sala.speaking(false);
    },
    resume() {
      paused = false;
    },
    skip() {
      skipFlag = true;
    },
    stop() {
      running = false;
      clearTimeout(wake);
      sala.speaking(false);
    },
  };
}
