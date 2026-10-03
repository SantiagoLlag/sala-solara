import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';
import { loadEnv } from 'vite';

// Las rutas del servidor leen secretos solo de process.env (en Vercel los pone la plataforma). En `astro dev`
// se cargan aquí desde .env*, sin pasar por el paquete.
if (process.argv.includes('dev')) {
  const local = loadEnv('development', process.cwd(), '');
  for (const [k, v] of Object.entries(local)) process.env[k] ??= v;
  // En local (pruebas y evaluaciones) el proxy usa la llave de pruebas si existe, no la de producción.
  if (local.ANTHROPIC_API_KEY_EVAL) process.env.ANTHROPIC_API_KEY = local.ANTHROPIC_API_KEY_EVAL;
}

// Sala Solara del Mar — vista privada del desarrollo (fork de la Sala Vista Vela y esta de la Sala Privada de Oleada).
// Todo es estático salvo /api/session (signed URL de ElevenLabs, fase 2) y /api/lead (correo al equipo).
export default defineConfig({
  output: 'static',
  adapter: vercel(),  // la puerta con clave es gate/gate.js, inyectada por scripts/add-gate.mjs después del build
  devToolbar: { enabled: false },
});
