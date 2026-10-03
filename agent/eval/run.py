#!/usr/bin/env python3
"""Batería mínima de pruebas de la concierge de Solara del Mar (calcada de push_tests.py + run_tests.py de Oleada).

1. Crea o actualiza en ElevenLabs Agent Testing las pruebas de tests.json (mapa id -> test_id en tests-map.json).
2. Corre las de cada idioma contra su agente (agent-id-es.txt / agent-id-en.txt), una vez, y espera el resultado.
3. Pasa el linter de rules.json sobre lo que dijo la agente (gratis, sin LLM).
Escribe runs/<run>/results.json y SUMMARY.md. Costo: una respuesta del agente y un juez por prueba (créditos de
ElevenLabs); no usa la llave de Anthropic.

Uso: python3 run.py --run v1            # todas
     python3 run.py --run v1 --only t1-,t8-
"""
import argparse, json, os, re, sys, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
AGENT_DIR = os.path.dirname(HERE)
ENV_PATHS = [  # los mismos que deploy.py; la llave nunca se imprime
    "/Users/santiagollagunolopez/Desktop/Sotheby´s/AI agents/.env",
    "/Users/santiagollagunolopez/Desktop/Sotheby´s/Solara agents/sala-solara/.env.development.local",
]


def load_api_key():
    for path in ENV_PATHS:
        if os.path.exists(path):
            for line in open(path, encoding="utf-8"):
                if line.startswith("ELEVENLABS_API_KEY=") and line.split("=", 1)[1].strip():
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    raise SystemExit("ELEVENLABS_API_KEY no está en los .env conocidos")

API = "https://api.elevenlabs.io/v1/convai"
KEY = load_api_key()
MAP = os.path.join(HERE, "tests-map.json")
IN_PROGRESS = {"pending", "running", "queued", "in_progress"}


def call(method, path, body=None, retries=4):
    for attempt in range(retries):
        req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"xi-api-key": KEY, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:800]
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(3 * (attempt + 1))
                continue
            raise RuntimeError(f"{method} {path} -> {e.code}: {detail}") from None


def lint(text, lang, rules):
    """Fallas duras (block) y avisos de estilo (log) de rules.json sobre el texto de la agente."""
    hard, soft = [], []
    neg = re.compile(rules["negators"], re.I)
    for sentence in re.split(r"(?<=[.?!])\s+", text):
        for kind, bucket in (("block", hard), ("log", soft)):
            for r in rules[kind]:
                if r.get("lang") and r["lang"] != lang:
                    continue
                m = re.search(r["pattern"], sentence, 0 if r.get("case") else re.I)
                if not m:
                    continue
                if r.get("negation_ok") and neg.search(sentence[: m.end()]):
                    continue
                if r["id"] == "distancias" and re.search(rules["distance_ok"], sentence, re.I):
                    continue
                bucket.append(f"{r['id']}: «{m.group(0)}»")
    words = len(text.split())
    if words > rules["limits"]["max_words"]:
        soft.append(f"largo: {words} palabras")
    if text.count("?") > rules["limits"]["max_questions"]:
        soft.append(f"preguntas: {text.count('?')}")
    return hard, soft


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    tests = json.load(open(os.path.join(HERE, "tests.json"), encoding="utf-8"))["tests"]
    if a.only:
        tests = [t for t in tests if any(t["id"].startswith(p) for p in a.only.split(","))]
    rules = json.load(open(os.path.join(AGENT_DIR, "rules.json"), encoding="utf-8"))
    mp = json.load(open(MAP)) if os.path.exists(MAP) else {}

    for t in tests:  # 1. alta o actualización
        body = {"name": f"SOLARA DEL MAR · {t['id']} · {t['name']}"[:200], "type": "llm", "chat_history": t["chat_history"],
                "success_condition": t["success_condition"], "success_examples": [], "failure_examples": []}
        if t["id"] in mp:
            call("PUT", f"/agent-testing/{mp[t['id']]}", body)
        else:
            mp[t["id"]] = call("POST", "/agent-testing/create", body)["id"]
    json.dump(mp, open(MAP, "w"), indent=2)

    results = []
    for lang in ("es", "en"):  # 2. una corrida por agente
        batch = [t for t in tests if t["lang"] == lang]
        if not batch:
            continue
        agent_id = open(os.path.join(AGENT_DIR, f"agent-id-{lang}.txt")).read().strip()
        inv = call("POST", f"/agents/{agent_id}/run-tests", {"tests": [{"test_id": mp[t["id"]]} for t in batch]})["id"]
        for _ in range(60):
            d = call("GET", f"/test-invocations/{inv}")
            runs = d.get("test_runs", [])
            if runs and not [r for r in runs if r.get("status") in IN_PROGRESS]:
                break
            time.sleep(5)
        by_tid = {mp[t["id"]]: t for t in batch}
        for r in d.get("test_runs", []):
            t = by_tid.get(r.get("test_id"), {})
            said = "".join((m.get("message") or "") for m in (r.get("agent_responses") or []) if m.get("role") == "agent").strip()
            tools = [tc.get("tool_name") for m in (r.get("agent_responses") or []) for tc in (m.get("tool_calls") or [])]
            why = (r.get("condition_result") or {}).get("rationale")
            why = why.get("summary") if isinstance(why, dict) else why
            hard, soft = lint(said, lang, rules)
            results.append({"id": t.get("id"), "lang": lang, "status": r.get("status"), "said": said, "tools": tools,
                            "why": why, "lint_hard": hard, "lint_soft": soft})

    run_dir = os.path.join(HERE, "runs", a.run)
    os.makedirs(run_dir, exist_ok=True)
    json.dump(results, open(os.path.join(run_dir, "results.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    ok = sum(1 for r in results if r["status"] == "passed" and not r["lint_hard"])
    lines = [f"# Corrida {a.run}", "", f"Pasaron {ok} de {len(results)} (juez de ElevenLabs y sin fallas duras del linter).", "",
             "| Prueba | Juez | Linter | Tools | Dijo |", "|---|---|---|---|---|"]
    for r in sorted(results, key=lambda x: x["id"] or ""):
        lint_txt = "; ".join(r["lint_hard"]) or ("estilo: " + "; ".join(r["lint_soft"]) if r["lint_soft"] else "ok")
        lines.append(f"| {r['id']} | {r['status']} | {lint_txt} | {', '.join(t for t in r['tools'] if t) or '—'} | {' '.join(r['said'].split())[:220]} |")
    fails = [r for r in results if r["status"] != "passed"]
    if fails:
        lines += ["", "## Por qué falló"] + [f"- **{r['id']}**: {str(r['why'])[:400]}" for r in fails]
    open(os.path.join(run_dir, "SUMMARY.md"), "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
