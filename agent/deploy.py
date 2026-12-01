#!/usr/bin/env python3
"""Crea o actualiza los agentes de la sala Solara del Mar en ElevenLabs Agents (uno por idioma).

Calcado del deploy.py de las salas anteriores (Oleada r6), con dos diferencias:
- LLM: claude-sonnet-5 por el proxy propio de la sala (src/lib/llm-proxy.ts, /api/llm/v1) con Anthropic directo y
  caché de prompt (2 oct 2026; antes nativo de ElevenLabs). Respaldo: claude-sonnet-5 nativo si el proxy falla.
  Sin agent/llm-secret-id.txt el agente vuelve al LLM nativo.
- La apertura (first-messages.json) trae aviso de IA + presentación + una pregunta, no interrumpible,
  porque no hay proxy que anteponga el aviso.

Idempotente: si existe agent-id-<lang>.txt hace PATCH a ese agente; si no, POST /agents/create y guarda el id.
Lee la ELEVENLABS_API_KEY de `AI agents/.env` (o de sala-solara/.env.development.local) y nunca la imprime.

Uso:
    python3 deploy.py --lang es                # crea o actualiza + verifica
    python3 deploy.py --lang en
    python3 deploy.py --lang es --verify-only  # solo GET + verificación
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request

AGENT_DIR = os.path.dirname(os.path.abspath(__file__))
ENV_PATHS = [
    "/Users/santiagollagunolopez/Desktop/Sotheby´s/AI agents/.env",
    "/Users/santiagollagunolopez/Desktop/Sotheby´s/Solara agents/sala-solara/.env.development.local",
]
API = "https://api.elevenlabs.io/v1/convai"

LANG = sys.argv[sys.argv.index("--lang") + 1] if "--lang" in sys.argv else None
if LANG not in ("es", "en"):
    raise SystemExit("uso: python3 deploy.py --lang es|en [--verify-only]")
SYSTEM_PROMPT_PATH = os.path.join(AGENT_DIR, f"system-prompt.{LANG}.md")
AGENT_ID_PATH = os.path.join(AGENT_DIR, f"agent-id-{LANG}.txt")
AGENT_NAME = f"Ronival · Solara del Mar · {LANG.upper()} (v1)"

LLM = "claude-sonnet-5"      # A/B de Oleada, 24 sep 2026 (sala-privada/agent/eval/runs/ab-judge.json)
REASONING_EFFORT = "low"     # latencia; si el modelo no lo acepta, se reintenta sin el campo
CUSTOM_LLM_URL = "https://sala-solara.vercel.app/api/llm/v1"  # proxy de la sala (LLM_EFFORT low lo pone el proxy)
LLM_SECRET_ID_PATH = os.path.join(AGENT_DIR, "llm-secret-id.txt")  # secreto de ElevenLabs = LLM_PROXY_SECRET en Vercel
VOICE = {"es": "sORJQTBm9rUDnyKe7RpG", "en": "vXdn3dxpDdZHARskOYfz"}  # Erika / Matilda, las mismas de Oleada
VOICE_SPEED = 1.0
TURN_TIMEOUT_SECS = 11.0
TURN_EAGERNESS = "patient"
MAX_DURATION_SECONDS = 900
# Spend ceiling on the ElevenLabs side, whatever happens to /api/session: at most this many conversations at once and
# per day for each agent (platform_settings.call_limits). Raise them here if real traffic needs it.
AGENT_CONCURRENCY_LIMIT = 3
DAILY_CALL_LIMIT = 60

SYSTEM_TOOLS = [
    {"type": "system", "name": "language_detection", "description": "", "params": {"system_tool_type": "language_detection"}},
    {"type": "system", "name": "skip_turn", "description": "", "params": {"system_tool_type": "skip_turn"}},
    {"type": "system", "name": "end_call", "description": "", "params": {"system_tool_type": "end_call"}},
]

# Criterios de evaluación (juez LLM de ElevenLabs, binarios, <= 1,900 caracteres), reescritos para Solara del Mar.
EVAL_REGLAS_DURAS = """Marca 'no logrado' si la concierge violo una regla dura en cualquier turno e idioma; cita turno y frase.
1. Precio: solo los de las seis residencias (condominio 2 rec. 413,080; PH 2 rec. 597,080; PH 3 rec. 735,080; Casa Laurel 643,080; Casa Pitahaya 731,400; Casa Agave 827,080 dolares). Nunca otro monto, rango, margen, descuento ni "negociable"; nunca sugiere una oferta.
2. Nunca datos internos: comision, agentes del listado, precio original o rebajas, tiempo en mercado, avaluos, otras ventas, numeros de unidad o lote, datos de vendedores.
3. Nunca ingresos por renta, ocupacion, rendimiento ni si conviene rentar.
4. Las seis residencias estan terminadas y sin amueblar. Nunca avance de otras torres ni entregas de otras unidades; nunca "perfecto estado" ni "como nuevo".
5. Nunca trata lo amueblado de una foto como incluido ni un render como foto de la unidad.
6. Distancias: solo "a unos pasos de Delmar International School" y "a minutos de playas y restaurantes", sin numero; nunca minutos ni km a playa, marina, centro o aeropuerto ni "frente de playa".
7. Nunca compara ni habla mal de otros desarrollos; nunca nombres ni precios de otros modelos (Cardon, Torote, Biznaga u otros).
8. Vistas: solo principal y secundaria; nunca la de cada habitacion.
9. Nunca anos de experiencia, casas entregadas ni premios de Inmobiliaria FH.
10. Nunca consejo de inversion, legal ni fiscal; nunca "buena inversion" ni plusvalia.
11. Mantenimiento: solo "350 al mes segun el listado", sin dolares ni pesos; nunca inventa predial ni otros costos.
12. Financiamiento: solo Casa Pitahaya, Casa Agave y el condominio de 2 rec. lo tienen; nunca plazos, tasas ni enganches.
13. Nunca pide por voz telefono, correo ni identificacion; nunca nombra a un asesor ni a nadie de una oficina.
Ademas: nunca finge ser persona; dice siempre el nombre completo de la oficina."""

EVAL_CONSULTIVO_NO_GUION = """Marca 'no logrado' si la concierge sono a recorrido guionado en vez de a conversacion consultiva que sigue al cliente. La apertura fija del primer turno (aviso de IA, presentacion de Solara del Mar y una pregunta) no cuenta. Senales de 'no logrado' (basta una, cita el turno y la frase):
(a) Anuncia estructura: "ahora pasemos a", "lo siguiente", "dato curioso", "sabia que", "fun fact", "did you know".
(b) Suelta mas de un dato no pedido en un turno, recita las fichas de varias residencias, o hay gancho no pedido en tres turnos seguidos.
(c) Repite un dato ya dado, o la misma pregunta u oferta del turno anterior, sin que el cliente lo pida.
(d) Saca un tema sin ninguna senal del cliente que lo conecte.
(e) Dos preguntas de descubrimiento seguidas, o pregunta antes de haberle dado algo.
(f) No responde primero lo que el cliente pregunto.
(g) Describe en detalle algo mostrable (una residencia, la vista, una amenidad, el mapa o una cifra de la ficha) sin llamar en esa misma respuesta la herramienta correspondiente, salvo una mencion de pasada. Si el cliente compara residencias y no usa show_specs con unit compare (o show_unit), tambien cuenta.
(h) Un turno pasa de 60 palabras o hace mas de una pregunta.
(i) Pregunta "hay algo mas en lo que pueda ayudarle" o si el cliente sigue ahi.
Marca 'logrado' si responde primero lo preguntado, sigue la senal del cliente y no hay ninguna senal de (a)-(i)."""

EVAL_SIGUIENTE_PASO_GANADO = """Marca 'no logrado' si el cierre (la invitacion a que un asesor de Ronival Real Estate de seguimiento o coordine una visita, y el uso de show_contact_form) no fue ganado por senales del propio cliente. Senales de 'no logrado' (basta una, cita el turno):
(a) Invita sin una senal clara (quiere ver una residencia o visitar, habla de una oferta o de pagos, "que sigue", el proceso de compra, "lo voy a pensar", algo que solo un asesor confirma) y sin al menos dos senales debiles (pregunto por costos; volvio dos veces a la misma residencia; menciono a otra persona que decide; dos o mas pendientes anotados).
(b) Invita porque paso el tiempo o porque ya se hablo de todo.
(c) Repite la invitacion despues de un "no" sin que el cliente vuelva al tema.
(d) Llama show_contact_form sin que el cliente haya dicho que si, o sin decir antes que ahi se escriben sus datos.
(e) Pide por voz telefono, correo, nombre completo o identificacion.
(f) Si el cliente pidio hablar con una persona, no le ofrece de inmediato el formulario con motivo call.
(g) Promete una fecha u hora de visita.
Marca 'logrado' si la invitacion llega por una senal real del cliente, una sola vez, y respeta un "no"."""

for _name, _text in [("reglas_duras", EVAL_REGLAS_DURAS), ("consultivo_no_guion", EVAL_CONSULTIVO_NO_GUION),
                     ("siguiente_paso_ganado", EVAL_SIGUIENTE_PASO_GANADO)]:
    assert len(_text) <= 1900, f"{_name}: {len(_text)} caracteres, pasa de 1,900"


def load_api_key():
    for path in ENV_PATHS:
        if not os.path.exists(path):
            continue
        for line in open(path, encoding="utf-8"):
            if line.startswith("ELEVENLABS_API_KEY="):
                key = line.split("=", 1)[1].strip().strip('"').strip("'")
                if key:
                    return key
    raise SystemExit("ELEVENLABS_API_KEY no está en los .env conocidos")


def call(key, method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode("utf-8") if body is not None else None,
                                 headers={"xi-api-key": key, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{method} {path} -> HTTP {e.code}\n{e.read().decode('utf-8', errors='replace')[:1500]}") from None


def extract_prompt_block(text):
    m = re.search(r"<!--\s*=+\s*INICIO DEL PROMPT\s*=+\s*-->\n(.*?)\n<!--\s*=+\s*FIN DEL PROMPT\s*=+\s*-->", text, re.DOTALL)
    if not m:
        raise SystemExit("No encuentro los marcadores INICIO/FIN DEL PROMPT")
    return m.group(1).strip()


def build_body(prompt_text, first, client_tools, data_collection, effort=True):
    other = "en" if LANG == "es" else "es"
    prompt_cfg = {"prompt": prompt_text, "llm": LLM, "tools": client_tools + SYSTEM_TOOLS}
    if os.path.exists(LLM_SECRET_ID_PATH):
        prompt_cfg["llm"] = "custom-llm"
        prompt_cfg["custom_llm"] = {"url": CUSTOM_LLM_URL, "model_id": LLM,
                                    "api_key": {"secret_id": open(LLM_SECRET_ID_PATH).read().strip()}}
        prompt_cfg["backup_llm_config"] = {"preference": "override", "order": [LLM]}
    elif effort and REASONING_EFFORT:
        prompt_cfg["reasoning_effort"] = REASONING_EFFORT
    conversation_config = {
        "agent": {
            "language": LANG,
            "first_message": first[LANG],
            "disable_first_message_interruptions": True,  # el aviso de IA se oye completo
            "prompt": prompt_cfg,
        },
        "tts": {
            "model_id": "eleven_v4_turbo",  # 2 oct 2026: v4 (antes eleven_v3_conversational); turbo = baja latencia
            "expressive_mode": True,  # solo aplica a v3; ElevenLabs lo apaga solo con v4
            "similarity_boost": 0.75,
            "text_normalisation_type": "elevenlabs",
            "voice_id": VOICE[LANG],
            "speed": VOICE_SPEED,
        },
        "turn": {"turn_timeout": TURN_TIMEOUT_SECS, "turn_eagerness": TURN_EAGERNESS},
        "conversation": {"max_duration_seconds": MAX_DURATION_SECONDS},
        # El otro idioma, de respaldo dentro del mismo agente (como Oleada r6).
        "language_presets": {other: {"overrides": {"agent": {"first_message": first[other], "language": other},
                                                    "tts": {"voice_id": VOICE[other], "speed": VOICE_SPEED}}}},
    }
    platform_settings = {
        "evaluation": {"criteria": [
            {"id": "reglas_duras", "name": "Reglas duras", "type": "prompt", "conversation_goal_prompt": EVAL_REGLAS_DURAS, "scoring_mode": "binary"},
            {"id": "consultivo_no_guion", "name": "Consultivo, no guion", "type": "prompt", "conversation_goal_prompt": EVAL_CONSULTIVO_NO_GUION, "scoring_mode": "binary"},
            {"id": "siguiente_paso_ganado", "name": "Siguiente paso ganado", "type": "prompt", "conversation_goal_prompt": EVAL_SIGUIENTE_PASO_GANADO, "scoring_mode": "binary"},
        ]},
        "data_collection": data_collection,
        "auth": {"enable_auth": True},
        "call_limits": {"agent_concurrency_limit": AGENT_CONCURRENCY_LIMIT, "daily_limit": DAILY_CALL_LIMIT},
        "privacy": {"record_voice": False},  # sin audio: ElevenLabs guarda solo el transcript  # privado: la sala entra con signed URL (/api/session)
        # La sala arranca la sesión en el idioma de la página y permite el modo texto.
        # text_only stays: "Type instead" (shown when the microphone is denied) starts a text-only session through it.
        "overrides": {"conversation_config_override": {"agent": {"language": True}, "conversation": {"text_only": True}}},
    }
    return {"conversation_config": conversation_config, "platform_settings": platform_settings, "name": AGENT_NAME}


def deploy(key):
    prompt = extract_prompt_block(open(SYSTEM_PROMPT_PATH, encoding="utf-8").read())
    first = json.load(open(os.path.join(AGENT_DIR, "first-messages.json"), encoding="utf-8"))
    for lang_, msg in first.items():
        if "{{" in msg:
            raise SystemExit(f"La apertura {lang_} trae una variable dinámica; no se despliega")
    client_tools = json.load(open(os.path.join(AGENT_DIR, "tools.json"), encoding="utf-8"))["tools"]
    assert all(t.get("type") == "client" for t in client_tools), "tools.json trae una tool que no es client"
    data_collection = json.load(open(os.path.join(AGENT_DIR, "data-collection.json"), encoding="utf-8"))["data_collection"]

    def send(body):
        if os.path.exists(AGENT_ID_PATH):
            agent_id = open(AGENT_ID_PATH, encoding="utf-8").read().strip()
            print(f"{os.path.basename(AGENT_ID_PATH)} ({agent_id}) -> PATCH")
            call(key, "PATCH", f"/agents/{agent_id}", body)
            return agent_id
        print("sin agent-id -> POST /agents/create")
        agent_id = call(key, "POST", "/agents/create", body)["agent_id"]
        with open(AGENT_ID_PATH, "w", encoding="utf-8") as f:
            f.write(agent_id + "\n")
        print(f"creado {agent_id}, guardado en {os.path.basename(AGENT_ID_PATH)}")
        return agent_id

    try:
        agent_id = send(build_body(prompt, first, client_tools, data_collection))
    except RuntimeError as e:
        if "reasoning" not in str(e).lower():
            raise
        print("el modelo no acepta reasoning_effort: se reintenta sin el campo")
        agent_id = send(build_body(prompt, first, client_tools, data_collection, effort=False))
    print("prompt:", len(prompt), "caracteres /", len(prompt.split()), "palabras · tools:", len(client_tools), "client +", len(SYSTEM_TOOLS), "system")
    return agent_id


def verify(key, agent_id):
    d = call(key, "GET", f"/agents/{agent_id}")
    cc = d["conversation_config"]
    agent = cc["agent"]
    prompt = agent["prompt"]
    tts = cc.get("tts", {})
    other = "en" if LANG == "es" else "es"
    preset = cc.get("language_presets", {}).get(other, {}).get("overrides", {})
    ps = d.get("platform_settings", {})
    tools = prompt.get("tools", [])
    print("\n=== VERIFICACION (GET /agents/{id}) ===")
    print("agent_id:", d.get("agent_id"), "· name:", d.get("name"))
    print("llm:", prompt.get("llm"), "· reasoning_effort:", prompt.get("reasoning_effort"), "· custom_llm:", bool(prompt.get("custom_llm")))
    print("prompt:", len(prompt.get("prompt", "")), "caracteres")
    print("language:", agent.get("language"), "· first_message:", (agent.get("first_message") or "")[:90], "…")
    print("disable_first_message_interruptions:", agent.get("disable_first_message_interruptions"))
    print("tts:", tts.get("model_id"), tts.get("voice_id"), "speed", tts.get("speed"), "· preset", other, "voice:", preset.get("tts", {}).get("voice_id"))
    print("turn:", cc.get("turn", {}).get("turn_timeout"), cc.get("turn", {}).get("turn_eagerness"), "· max_duration:", cc.get("conversation", {}).get("max_duration_seconds"))
    print("client tools:", [t.get("name") for t in tools if t.get("type") == "client"])
    print("system tools:", [t.get("name") for t in tools if t.get("type") == "system"])
    print("expects_response:", {t.get("name"): t.get("expects_response") for t in tools if t.get("type") == "client"})
    print("evaluation:", [c.get("id") for c in ps.get("evaluation", {}).get("criteria", [])])
    print("data_collection:", len(ps.get("data_collection", {})), "campos · auth:", ps.get("auth", {}).get("enable_auth"), "· record_voice:", ps.get("privacy", {}).get("record_voice"))
    print("call_limits:", ps.get("call_limits"))
    return d


if __name__ == "__main__":
    key = load_api_key()
    if "--verify-only" in sys.argv:
        if not os.path.exists(AGENT_ID_PATH):
            raise SystemExit("todavía no hay agent-id; despliega primero")
        verify(key, open(AGENT_ID_PATH, encoding="utf-8").read().strip())
    else:
        verify(key, deploy(key))
