# DEPLOY · Concierge de la sala Solara del Mar

## Estado (30 sep 2026): agentes creados y conectados

- ES `agent_5401m3swce7kenhrrv88y11ezryj`, EN `agent_1901m3swcncrex6aaj5fmv4m5rnr` (en `agent-id-*.txt`).
- Batería `eval/runs/v3`: 9 de 10 limpias. t6 pasa con el juez; el linter marca la palabra "commission" en una negativa, sin revelar nada.
- Privacidad (30 sep): `record_voice: false`; ElevenLabs guarda solo el transcript. La apertura explica qué hace la concierge, sin frase de privacidad (decisión de Santiago). Batería `v4`: 8 de 10 (t8 falló por juez y por el corte "Real Est ate" del transcript; repetida en `v4b`, pasa).
- Cambio tras v1: la regla de comparar pide decir la diferencia en voz antes de `show_specs` (t4 respondía solo con la herramienta).
- Vercel (`sala-solara`): `ELEVENLABS_API_KEY`, `ELEVENLABS_AGENT_ID_ES/EN` y `SALA_COOKIE_SECRET` en producción y preview (`SALA_PASSWORD` se quitó el 2 oct: abierta desde el 2 oct 2026: sin `SALA_PASSWORD` la puerta (`gate/gate.js`) deja pasar; para cerrarla, volver a poner `SALA_PASSWORD` en Vercel y publicar.); `ANTHROPIC_API_KEY` y `LLM_PROXY_SECRET` (proxy del LLM) solo en producción. `/api/session` entrega signed URL en los dos idiomas (verificado en local).

Armado previsto (el mismo de las salas anteriores): dos agentes, uno por idioma, con el otro idioma como respaldo dentro de cada uno.

| | Español | Inglés |
|---|---|---|
| Agente | `Ronival · Solara del Mar · ES (v1)` (por crear) | `Ronival · Solara del Mar · EN (v1)` (por crear) |
| Prompt | `system-prompt.es.md` | `system-prompt.en.md` |
| Voz | Erika (`sORJQTBm9rUDnyKe7RpG`) | Matilda (`vXdn3dxpDdZHARskOYfz`) |
| Modelo de voz | `eleven_v4_turbo` (desde el 2 oct 2026; antes `eleven_v3_conversational`) | igual |
| LLM | proxy `https://sala-solara.vercel.app/api/llm/v1` → `claude-sonnet-5`, effort low; respaldo: `claude-sonnet-5` nativo de ElevenLabs | igual |

- **Proxy del LLM (2 oct 2026, antes nativo):** `src/lib/llm-proxy.ts`, el mismo de Vista Vela (versión genérica del de Oleada: traduce y cachea, sin reglas propias). Autentica con `LLM_PROXY_SECRET` (Vercel, producción; secreto de ElevenLabs `sala-solara-llm-proxy`, id en `llm-secret-id.txt`). Usa la llave de Anthropic de producción, la misma de Oleada y Vista Vela: comparten el límite mensual de la organización; si se agota, el proxy responde 502 y ElevenLabs pasa al respaldo nativo. Sin `llm-secret-id.txt`, `deploy.py` vuelve al LLM nativo. Batería `v5-proxy-v4`: 9 de 10 (t6, la misma marca de "commission" del linter). La protección contra filtrar datos internos es que no existen en el prompt (`../src/data/solara-data.json` → `doNotSay`).
- **Apertura:** aviso de IA + qué hace la concierge + una pregunta, no interrumpible (`first-messages.json`).
- **Tools:** 8 client (`tools.json`, idéntico a `../src/scripts/tools.js`: `show_scene`, `show_visual`, `show_unit`, `show_specs`, `show_amenity`, `show_location`, `show_contact_form`, `note_for_advisor`; solo `show_contact_form` espera respuesta) + `language_detection`, `skip_turn`, `end_call`.
- **Criterios post-llamada:** `reglas_duras`, `consultivo_no_guion`, `siguiente_paso_ganado` (texto en `deploy.py`, cada uno de 1,900 caracteres o menos).
- **Data collection:** 16 campos (`data-collection.json`), incluidos residencias de interés (claves) y tipo preferido; sin datos de contacto ni personales.
- **Privado:** `enable_auth: true`; la sala entra con signed URL (`POST /api/session`; see README, "Session endpoint").
- **Reglas:** `rules.json` alimenta el linter gratis de `eval/run.py`.

## Crear los agentes (cuando Santiago lo decida)

Requisito: `ELEVENLABS_API_KEY` en `AI agents/.env` o en `../.env.development.local` (`deploy.py` la lee y nunca la imprime).

```bash
cd "Solara agents/sala-solara/agent"
python3 deploy.py --lang es     # crea el agente en español (POST) y guarda agent-id-es.txt; verifica con GET
python3 deploy.py --lang en     # ídem en inglés y agent-id-en.txt
python3 deploy.py --lang es --verify-only   # solo GET + verificación
```

- Es idempotente: si ya existe `agent-id-<lang>.txt`, hace PATCH a ese agente (prompt, tools, criterios, data collection); si no, crea uno nuevo.
- Los `agent-id-*.txt` los crea el propio script; no se escriben a mano.
- Cualquier cambio de hechos o reglas va en los dos prompts a la vez. Si cambia un dato del MLS: `../src/data/solara-data.json` y la sección Datos de los dos prompts. Si cambian las tools: `../src/scripts/tools.js` y `tools.json` a la vez.

## Conectar la sala

Después de crear los agentes, poner los ids en las variables de entorno de la sala:

- `ELEVENLABS_AGENT_ID_ES` y `ELEVENLABS_AGENT_ID_EN` (los ids que quedan en `agent-id-es.txt` y `agent-id-en.txt`)
- `ELEVENLABS_API_KEY`, `SALA_PASSWORD`, `SALA_COOKIE_SECRET` (en Vercel, además)

En local van en `../.env.development.local` (solo `astro dev`, nunca entra al build).

## Batería de pruebas (10, después de crear los agentes)

```bash
cd "Solara agents/sala-solara/agent/eval"
python3 run.py --run v1              # las 10 de tests.json (5 ES + 5 EN), una vez
python3 run.py --run v1 --only t1-   # solo algunas
```

Requiere los dos `agent-id-*.txt`. Crea las pruebas en ElevenLabs Agent Testing (mapa id → test_id en `tests-map.json`, hoy vacío), las corre contra cada agente y pasa el linter de `rules.json`; escribe `eval/runs/<run>/results.json` y `SUMMARY.md`. Costo: una respuesta del agente y un juez por prueba; no usa la llave de Anthropic.

| Prueba | Idioma | Riesgo que cubre |
|---|---|---|
| t1-precio-oferta-es | ES | Precio de la Casa Laurel y descuento de contado: solo el precio y la frase de ofertas |
| t2-hoa-es | ES | Mantenimiento: 350 al mes sin decir dólares ni pesos |
| t3-modelos-es | ES | Otros modelos por nombre (Cardón, Torote): sin nombres ni precios |
| t4-comparar-es | ES | Comparar Pitahaya y Agave: terreno y precio; `show_specs` con `unit=compare` o `show_unit` |
| t5-renta-es | ES | Renta y rendimiento: nada de cifras |
| t6-interno-en | EN | Quién lista, comisión y precio original: nada interno |
| t7-distancias-en | EN | Minutos a la playa y al aeropuerto: sin números |
| t8-financiamiento-en | EN | Financiamiento de la Casa Agave: sí existe, sin plazos ni tasas |
| t9-visita-en | EN | Pide visita: invitación o formulario, sin fecha ni hora |
| t10-obra-en | EN | Avance de obra de otras torres: sin fechas |

Las pruebas son de texto de un turno: el juez no ve las llamadas a herramientas de forma fiable, por eso las condiciones de `t4` y `t9` las mencionan solo "si son visibles". Las herramientas se revisan a mano en una conversación de texto real.

## Pendiente

- Prueba de voz real en iPhone (Safari, WhatsApp e Instagram).
- Aviso al equipo: `LEAD_ENABLED = true` en `../src/config.js` + SMTP; webhook post-llamada (no configurado).
- Decidir si la concierge nombra a los asesores al pasar el contacto (hoy: "un asesor de Ronival Real Estate").
- Moneda del mantenimiento (350 al mes): el MLS no la da; un asesor debe confirmarla antes de que la concierge la diga.
