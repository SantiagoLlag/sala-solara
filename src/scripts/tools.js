// Registro de client tools de la sala Solara del Mar. Las mismas funciones las llamará la concierge de ElevenLabs
// (agent/tools.json debe ser idéntico a este catálogo) y hoy las llama el recorrido guiado de demostración.
// Cada respuesta al LLM sale de los datos (FlexMLS, src/data/solara-data.json); nunca de texto escrito a mano.
import { t, fmtUsd, fmtArea, fmtNum, spokenUsd } from './i18n.js';
import { USER_WINS_MS, CONTACT_TOOL_TIMEOUT_MS } from '../config.js';
import { SPEC_FIELDS } from './scenes.js';

export const NAVIGABLE_SCENES = ['view', 'residences', 'amenities', 'location', 'specs', 'buying', 'overview'];
export const CONTACT_REASONS = ['private-visit', 'offer', 'call', 'other'];
export const ADVISOR_TOPICS = [
  'rental_policy', 'hoa_fees', 'payment_plans', 'other_models', 'construction', 'offer', 'financing', 'pets', 'parking', 'closing_costs', 'showing', 'other',
];

/**
 * @param {object} sala  API de la sala: { D, lang(), userActiveRecently(), queuePending(fn, what), showScene(id),
 *                       showVisual(id), showUnit(id|null), showSpecs(field, unitId|null|undefined), showAmenity(id),
 *                       showLocation(place), currentUnit(), openContact(reason, opts) => Promise<'submitted'|'dismissed'>,
 *                       log(type, data) }
 */
export function createTools(sala) {
  const X = sala.D.listing;
  const C = sala.D.complex;
  const lang = () => sala.lang();
  const es = () => lang() === 'es';
  const tx = (o) => (o ? o[lang()] ?? o.en : '');
  const mediaIds = new Set(sala.D.media.items.map((m) => m.id));
  const amenityIds = C.amenities.map((a) => a.id);
  const placeIds = C.location.places.map((p) => p.id);
  const unitKeys = X.units.map((u) => u.key);

  const err = (msg) => `error: ${msg}`;
  /** Acepta la clave (casa-laurel) o el MLS # (26-1826). */
  const findUnit = (v) => X.units.find((u) => u.key === v || u.id === v) || null;

  // "El usuario gana": si tocó la pantalla hace < USER_WINS_MS, la vista no se mueve; se ofrece el chip.
  const guarded = (what, apply) => {
    if (sala.userActiveRecently(USER_WINS_MS)) {
      sala.queuePending(apply, what);
      sala.log('tool_deferred', { what });
    } else {
      apply();
    }
  };

  const wrap = (name, fn) => async (params = {}) => {
    try {
      const out = await fn(params || {});
      sala.log('tool', { name, params, ok: !String(out).startsWith('error') });
      return out;
    } catch (e) {
      console.error(`[sala] tool ${name} failed`, e);
      sala.log('tool', { name, params, ok: false });
      return err(`${name} failed on the client: ${e?.message || e}`);
    }
  };

  const areaText = (a) => fmtArea(a, lang()).join(' / ');
  const lotText = (a) => (es() ? `${fmtNum(a.m2, 'es', 0)} m²` : `${fmtNum(a.m2, 'en', 0)} m² (about ${fmtNum(Math.round(a.m2 * 10.7639), 'en', 0)} sq ft)`);
  const list = (items) => items.map((i) => i[lang()]).join(', ');
  const L = () => t(lang());
  const baths = (u) => L().bathsValue(u.rooms.bathsFull, u.rooms.bathsHalf);
  const views = (u) => [u.views.primary, u.views.secondary].filter(Boolean).map(tx).join(' · ') || '—';

  /** Texto hablable de un campo para una unidad (solo datos del MLS). */
  const unitSpec = (u, field) => {
    const U = L().specs;
    switch (field) {
      case 'price':
        return `${U.price}: ${spokenUsd(u.price.usd, lang())} (${fmtUsd(u.price.usd, lang())})`;
      case 'areas':
        return [`${U.total}: ${areaText(u.areas.total)}`, `${U.ac}: ${areaText(u.areas.ac)}`, `${U.terraces}: ${areaText(u.areas.terraces)}`, u.areas.lot ? `${U.lot}: ${lotText(u.areas.lot)}` : ''].filter(Boolean).join(' · ');
      case 'terraces':
        return `${U.terraces}: ${areaText(u.areas.terraces)}`;
      case 'lot':
        return u.areas.lot ? `${U.lot}: ${lotText(u.areas.lot)}` : `${U.lot}: — (${es() ? 'condominio' : 'condominium'})`;
      case 'rooms':
        return `${U.bedrooms}: ${u.rooms.bedrooms} · ${U.baths}: ${baths(u)}`;
      case 'level':
        return `${U.level}: ${tx(u.level)}`;
      case 'view':
        return `${U.view}: ${views(u)}`;
      case 'parking':
        return `${U.parking}: ${L().parkingValue(u.parking.spaces, u.parking.kind)}`;
      case 'financing':
        return `${U.financing}: ${u.sellerFinancing ? U.financingYes : U.financingNo}`;
      case 'features':
        return `${U.features}: ${list(u.features)}`;
      case 'appliances':
        return `${U.appliances}: ${list(u.appliances)}`;
      case 'climate':
        return `${U.climate}: ${tx(u.climate)}`;
      default:
        return '';
    }
  };
  /** Campos comunes a todo el desarrollo. */
  const commonSpec = (field) => {
    const U = L().specs;
    const K = X.common;
    switch (field) {
      case 'delivery':
        return `${U.construction}: ${tx(K.construction)} (${K.construction.year}) · ${U.delivery}: ${tx(K.delivery)}`;
      case 'pets':
        return `${U.pets}: ${K.pets.allowed ? U.petsYes : '—'}`;
      case 'amenities':
        return `${U.amenities}: ${C.amenities.map((a) => tx(a.label)).join(', ')}`;
      case 'costs':
        // El MLS no da la moneda de la HOA: se dice el número y se aclara.
        return es()
          ? `${U.hoa}: ${fmtNum(K.hoa.amount, 'es', 0)} al mes según el MLS, que no indica la moneda; un asesor la confirma. Predial: sin dato en el MLS.`
          : `${U.hoa}: ${fmtNum(K.hoa.amount, 'en', 0)} per month per the MLS, which does not state the currency; an advisor confirms it. Property tax: not in the MLS.`;
      case 'utilities':
        return `${U.electricity}: ${tx(K.utilities.electricity)} · ${U.water}: ${tx(K.utilities.water)} · ${U.internet}: ${tx(K.utilities.internet)}`;
      case 'title':
        return `${U.titleDeed}: ${tx(K.title)}`;
      case 'showing':
        return `${U.showing}: ${tx(K.showing)}`;
      default:
        return null;
    }
  };
  const nameOf = (u) => `${tx(u.name)} (MLS ${u.id}, key ${u.key})`;
  const specText = (field, u) => {
    const common = commonSpec(field);
    if (common !== null) return common;
    if (u) return `${nameOf(u)}: ${unitSpec(u, field)}`;
    return X.units.map((x) => `${tx(x.short)} [${x.key}]: ${unitSpec(x, field).replace(/^[^:]+:\s*/, '')}`).join(' | ');
  };
  const residencesText = () => X.units.map((u) => `${tx(u.short)} [${u.key}]: ${fmtUsd(u.price.usd, lang())}, ${u.rooms.bedrooms} ${es() ? 'rec.' : 'BR'}`).join(' | ');
  const unitSummary = (u) => ['price', 'rooms', 'areas', 'level', 'view', 'parking', 'financing'].map((f) => unitSpec(u, f)).join(' · ');

  const tools = {
    show_scene: ({ scene }) => {
      if (!NAVIGABLE_SCENES.includes(scene)) return err(`unknown scene ${JSON.stringify(scene)}. Valid scenes: ${NAVIGABLE_SCENES.join(', ')}.`);
      guarded(`scene ${scene}`, () => sala.showScene(scene));
      return scene === 'residences' ? residencesText() : 'ok';
    },

    show_visual: ({ id }) => {
      if (!mediaIds.has(id)) return err(`unknown visual id ${JSON.stringify(id)}. The screen did not change.`);
      guarded(`visual ${id}`, () => sala.showVisual(id));
      return 'ok';
    },

    // Abre una residencia (fotos y datos). Sin unit, vuelve a la cuadrícula de las seis.
    show_unit: ({ unit } = {}) => {
      if (unit == null || unit === '') {
        guarded('residences', () => sala.showUnit(null));
        return residencesText();
      }
      const u = findUnit(unit);
      if (!u) return err(`unknown unit ${JSON.stringify(unit)}. Valid: ${unitKeys.join(', ')}.`);
      guarded(`unit ${u.key}`, () => sala.showUnit(u.id));
      return `${nameOf(u)}: ${unitSummary(u)}`;
    },

    // Abre la ficha técnica (una residencia) o el comparador (unit = "compare") y resalta el campo pedido.
    // Sin unit, usa la residencia que el cliente está viendo; si no hay, el comparador.
    show_specs: ({ field, unit } = {}) => {
      const f = field == null || field === '' ? null : field;
      if (f && !SPEC_FIELDS[f]) return err(`unknown field ${JSON.stringify(field)}. Valid: ${Object.keys(SPEC_FIELDS).join(', ')}.`);
      let u = null;
      if (unit === 'compare') u = null;
      else if (unit != null && unit !== '') {
        u = findUnit(unit);
        if (!u) return err(`unknown unit ${JSON.stringify(unit)}. Valid: ${unitKeys.join(', ')}, compare.`);
      } else u = findUnit(sala.currentUnit());
      guarded(`specs ${u ? u.key : 'compare'} ${f || 'all'}`, () => sala.showSpecs(f, u ? u.id : null));
      if (f) return specText(f, u);
      return u ? `${nameOf(u)}: ${unitSummary(u)}` : X.units.map((x) => `${tx(x.short)} [${x.key}]: ${unitSummary(x)}`).join(' | ');
    },

    show_amenity: ({ id } = {}) => {
      const a = id == null || id === '' ? null : id;
      if (a && !amenityIds.includes(a)) return err(`unknown amenity ${JSON.stringify(id)}. Valid: ${amenityIds.join(', ')}.`);
      guarded(`amenity ${a || 'all'}`, () => sala.showAmenity(a));
      const all = `${L().specs.amenities}: ${C.amenities.map((x) => tx(x.label)).join(', ')}`;
      if (!a) return all;
      const item = C.amenities.find((x) => x.id === a);
      const hasPhoto = sala.D.media.items.some((m) => m.amenity === a);
      return `${tx(item.label)}${hasPhoto ? '' : es() ? ' (sin foto en la sala)' : ' (no photo in the salon)'} · ${all}`;
    },

    show_location: ({ place } = {}) => {
      const p = place == null || place === '' ? null : place;
      if (p && !placeIds.includes(p)) return err(`unknown place ${JSON.stringify(place)}. Valid: ${placeIds.join(', ')}.`);
      guarded(`location ${p || 'all'}`, () => sala.showLocation(p));
      const loc = C.location;
      return [`${loc.neighborhood}, ${loc.city}, ${loc.state}`, tx(loc.directions), ...loc.highlights.map(tx)].join(' ');
    },

    show_contact_form: ({ reason } = {}) => {
      if (!CONTACT_REASONS.includes(reason)) return err(`unknown reason ${JSON.stringify(reason)}. Valid: ${CONTACT_REASONS.join(', ')}.`);
      // Resuelve antes del tope de ~120 s de ElevenLabs; si el cliente envía después, la sala lo avisa con un contextual update.
      return new Promise((resolve) => {
        let done = false;
        const finish = (v) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(v);
        };
        const timer = setTimeout(() => finish('dismissed'), CONTACT_TOOL_TIMEOUT_MS);
        sala.openContact(reason, { fromTool: true }).then(finish);
      });
    },

    // Solo registra el pendiente para el asesor en el log de la sala (va en el brief).
    note_for_advisor: ({ topic } = {}) => {
      const topicId = ADVISOR_TOPICS.includes(topic) ? topic : 'other';
      sala.log('advisor_note', { topic: topicId, rawTopic: topicId === topic ? undefined : topic });
      return 'ok';
    },
  };

  const clientTools = {};
  for (const [name, fn] of Object.entries(tools)) clientTools[name] = wrap(name, fn);
  return { clientTools, specText };
}
