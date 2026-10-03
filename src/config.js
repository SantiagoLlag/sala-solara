// Sala Solara del Mar — configuración.
// Nada de aquí es una cifra del desarrollo: las cifras viven en src/data/solara-data.json (fuente oficial: FlexMLS).

/**
 * Nombre propio de la concierge. Pendiente de decisión.
 * null = sin nombre: "la concierge de Ronival Real Estate".
 */
export const AGENT_NAME = null;

/** Regla "el usuario gana": si tocó la pantalla en esta ventana, las show_* no mueven la vista. */
export const USER_WINS_MS = 8000;

/** Mandar overrides.agent.language al iniciar (habilitado en platform_settings.overrides por agent/deploy.py). */
export const SEND_LANGUAGE_OVERRIDE = true;

/** show_contact_form resuelve "dismissed" antes del tope de ~120 s de ElevenLabs. */
export const CONTACT_TOOL_TIMEOUT_MS = 110000;

/**
 * Canal de aviso al equipo encendido. false (vista privada): el formulario confirma en pantalla y los datos se quedan en
 * el dispositivo. true: además se manda a /api/lead (correo por SMTP; ver .env.example).
 */
export const LEAD_ENABLED = false;
