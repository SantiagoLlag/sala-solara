// Proxy de LLM propio para ElevenLabs ("Custom LLM", API chat_completions compatible con OpenAI) → Anthropic Messages.
//
// Por qué existe: con el LLM nativo de ElevenLabs la caché del prompt se vuelve a escribir en la mitad de los turnos y
// se paga 10 % más; con Anthropic directo la parte fija se cobra al 10 % (análisis del 2 oct 2026 en
// "Oleada agents/costo-por-minuto-agentes-2026-10-02.md"). Es la versión genérica del proxy de Oleada
// (sala-privada/src/lib/llm-proxy.ts): traduce, cachea y nada más; sin reglas propias de una sala.
//
// Autenticación: Authorization: Bearer LLM_PROXY_SECRET. Variables: ANTHROPIC_API_KEY, LLM_MODEL (por defecto
// claude-sonnet-5), LLM_EFFORT (por defecto low). Si Anthropic no responde, devuelve 502 y ElevenLabs usa el respaldo
// (claude-sonnet-5 nativo, backup_llm_config en agent/deploy.py).

type OAIToolCall = { id: string; type?: 'function'; function: { name: string; arguments: string } };
type OAIMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool' | 'developer';
  content?: string | Array<{ type: string; text?: string }> | null;
  tool_calls?: OAIToolCall[];
  tool_call_id?: string;
};
type OAITool = { type: 'function'; function: { name: string; description?: string; parameters?: unknown } };
type Block = Record<string, unknown>;
type AMessage = { role: 'user' | 'assistant'; content: Block[] };

const env = (key: string): string | undefined => {
  // Solo process.env: import.meta.env haría que Vite hornee los secretos del .env en el paquete del servidor.
  const value = process.env[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

const text = (c: OAIMessage['content']): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => p.text ?? '').join('') : '';

const parseArgs = (s: string): Record<string, unknown> => {
  try {
    const v = s ? JSON.parse(s) : {};
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const sse = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;

// Si el stream de Anthropic se corta antes de que la concierge diga algo: nunca silencio.
const FALLBACK: Record<string, string> = {
  es: 'Perdone, se me cortó un momento. ¿Me lo repite?',
  en: 'Sorry, I lost you for a moment. Could you say that again?',
};

/** Convierte la conversación de OpenAI (como la manda ElevenLabs) al formato de Anthropic, con caché. */
export function toAnthropic(messages: OAIMessage[], tools: OAITool[] | undefined) {
  const system = messages
    .filter((m) => m.role === 'system' || m.role === 'developer')
    .map((m) => text(m.content))
    .join('\n\n');
  const toolNames = new Set((tools ?? []).map((t) => t.function.name));
  const internal = new Set<string>();
  const out: AMessage[] = [];
  const push = (role: 'user' | 'assistant', blocks: Block[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === 'user') push('user', [{ type: 'text', text: text(m.content).trim() || '...' }]);
    else if (m.role === 'assistant') {
      const blocks: Block[] = [];
      const notes: Block[] = [];
      const t = text(m.content).trim();
      if (t) blocks.push({ type: 'text', text: t });
      for (const tc of m.tool_calls ?? []) {
        const name = tc.function?.name ?? '';
        if (!toolNames.has(name)) {
          // contextual_update y otras herramientas internas de ElevenLabs: el aviso de la sala ("user_viewing: …",
          // "ui_language: …", "contact_form: submitted …") llega en el resultado; en versiones viejas, en args.text.
          internal.add(tc.id);
          const legacy = parseArgs(tc.function?.arguments ?? '').text;
          if (typeof legacy === 'string' && legacy.trim()) notes.push({ type: 'text', text: legacy.trim() });
          continue;
        }
        blocks.push({ type: 'tool_use', id: tc.id, name, input: parseArgs(tc.function?.arguments ?? '') });
      }
      push('assistant', blocks);
      push('user', notes);
    } else if (m.role === 'tool') {
      const t = text(m.content).trim();
      if (m.tool_call_id && internal.has(m.tool_call_id)) {
        if (t && t !== '{}' && !/^session:/i.test(t)) push('user', [{ type: 'text', text: t }]);
      } else push('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: t || 'ok' }]);
    }
  }
  // Cada tool_use necesita su tool_result justo después (ElevenLabs manda llamadas sin resultado): se completan con
  // "ok", se quitan los resultados huérfanos y tool_result va antes que cualquier texto en el mensaje del usuario.
  for (let i = 0; i < out.length; i++) {
    const m = out[i];
    if (m.role !== 'assistant') continue;
    const ids = m.content.filter((b) => b.type === 'tool_use').map((b) => b.id as string);
    if (!ids.length) continue;
    let next = out[i + 1];
    if (!next || next.role !== 'user') {
      next = { role: 'user', content: [] };
      out.splice(i + 1, 0, next);
    }
    const have = new Set(next.content.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id as string));
    const missing = ids.filter((id) => !have.has(id)).map((id) => ({ type: 'tool_result', tool_use_id: id, content: 'ok' }));
    next.content = [...missing, ...next.content];
  }
  const known = new Set(out.flatMap((m) => m.content.filter((b) => b.type === 'tool_use').map((b) => b.id as string)));
  for (const m of out) m.content = m.content.filter((b) => b.type !== 'tool_result' || known.has(b.tool_use_id as string));
  for (const m of out) if (m.role === 'user' && !m.content.length) m.content.push({ type: 'text', text: '...' });
  for (const m of out)
    if (m.role === 'user') m.content.sort((x, y) => (x.type === 'tool_result' ? 0 : 1) - (y.type === 'tool_result' ? 0 : 1));

  // Anthropic exige empezar y terminar con el usuario (el primer mensaje de ElevenLabs es el saludo de la concierge).
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '[call connected]' }] });
  if (out[out.length - 1].role !== 'user') out.push({ role: 'user', content: [{ type: 'text', text: '[continue]' }] });

  // Caché: system, tools y el historial hasta el último bloque (3 de los 4 puntos permitidos).
  const last = out[out.length - 1];
  last.content[last.content.length - 1].cache_control = { type: 'ephemeral' };
  const aTools = (tools ?? []).map((t) => ({
    name: t.function.name,
    description: t.function.description ?? '',
    input_schema: (t.function.parameters as object) ?? { type: 'object', properties: {} },
  })) as Array<Record<string, unknown>>;
  if (aTools.length) aTools[aTools.length - 1].cache_control = { type: 'ephemeral' };
  const lang = system.match(/Your current language is:\s*([a-z]{2})=/)?.[1] === 'es' ? 'es' : 'en';
  return {
    system: system ? [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] : undefined,
    messages: out,
    tools: aTools.length ? aTools : undefined,
    lang,
  };
}

async function callAnthropic(key: string, payload: unknown, signal: AbortSignal) {
  return fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
}

export async function handleChatCompletions(request: Request): Promise<Response> {
  const secret = env('LLM_PROXY_SECRET');
  const key = env('ANTHROPIC_API_KEY');
  if (!secret || !key) return new Response('proxy not configured', { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return new Response('unauthorized', { status: 401 });

  const body = (await request.json()) as {
    messages?: OAIMessage[];
    tools?: OAITool[];
    max_tokens?: number;
    stream_options?: { include_usage?: boolean };
  };
  const model = env('LLM_MODEL') ?? 'claude-sonnet-5';
  const effort = env('LLM_EFFORT') ?? 'low';
  const { lang, ...conv } = toAnthropic(body.messages ?? [], body.tools);
  const payload = {
    model,
    max_tokens: Math.min(Math.max(body.max_tokens ?? 4096, 1024), 4096),
    stream: true,
    output_config: { effort },
    ...conv,
  };

  // Si ElevenLabs descarta el request (especulativo o interrumpido), se corta la llamada a Anthropic.
  const abort = new AbortController();
  request.signal?.addEventListener('abort', () => abort.abort());
  const t0 = Date.now();
  let retries = 0;
  let upstream: Response | null = null;
  for (;;) {
    try {
      upstream = await callAnthropic(key, payload, abort.signal);
      if (upstream.ok && upstream.body) break;
      console.error('[llm-proxy] anthropic error', upstream.status, (await upstream.text()).slice(0, 300));
    } catch (err) {
      if (abort.signal.aborted) return new Response(null, { status: 499 });
      console.error('[llm-proxy] fetch failed', String(err).slice(0, 200));
    }
    upstream = null;
    // Un solo reintento, y solo si todavía hay tiempo antes de que ElevenLabs pase al respaldo.
    if (retries >= 1 || Date.now() - t0 > 1500) break;
    retries++;
  }
  if (!upstream?.body)
    return new Response(JSON.stringify({ error: { message: 'upstream unavailable' } }), {
      status: 502,
      headers: { 'content-type': 'application/json' },
    });

  const id = `chatcmpl-${crypto.randomUUID()}`;
  const created = Math.floor(Date.now() / 1000);
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    sse({ id, object: 'chat.completion.chunk', created, model, choices: [{ index: 0, delta, finish_reason: finish }] });
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const reader = upstream.body.getReader();

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (s: string) => controller.enqueue(encoder.encode(s));
      const usage: Record<string, number> = {};
      let finish = 'stop';
      let firstTextMs: number | null = null;
      let spoke = false;
      // Cada herramienta sale entera al cerrar su bloque: un error a medias no manda una llamada truncada.
      let toolIndex = -1;
      const pending = new Map<number, { id: string; name: string; args: string }>();
      emit(chunk({ role: 'assistant', content: '' }));
      try {
        let buf = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n\n')) >= 0) {
            const raw = buf.slice(0, nl);
            buf = buf.slice(nl + 2);
            const line = raw.split('\n').find((l) => l.startsWith('data: '));
            if (!line) continue;
            let ev: Record<string, any>;
            try {
              ev = JSON.parse(line.slice(6));
            } catch {
              continue;
            }
            if (ev.type === 'message_start') Object.assign(usage, ev.message?.usage ?? {});
            else if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use')
              pending.set(ev.index, { id: ev.content_block.id, name: ev.content_block.name, args: '' });
            else if (ev.type === 'content_block_delta') {
              if (ev.delta?.type === 'text_delta' && ev.delta.text) {
                if (firstTextMs === null) firstTextMs = Date.now() - t0;
                spoke = true;
                emit(chunk({ content: ev.delta.text }));
              } else if (ev.delta?.type === 'input_json_delta') {
                const t = pending.get(ev.index);
                if (t) t.args += ev.delta.partial_json ?? '';
              }
            } else if (ev.type === 'content_block_stop' && pending.has(ev.index)) {
              const t = pending.get(ev.index)!;
              pending.delete(ev.index);
              if (firstTextMs === null) firstTextMs = Date.now() - t0;
              toolIndex += 1;
              emit(chunk({ tool_calls: [{ index: toolIndex, id: t.id, type: 'function', function: { name: t.name, arguments: t.args || '{}' } }] }));
            } else if (ev.type === 'message_delta') {
              Object.assign(usage, ev.usage ?? {});
              if (ev.delta?.stop_reason === 'tool_use') finish = toolIndex >= 0 ? 'tool_calls' : 'stop';
              else if (ev.delta?.stop_reason === 'max_tokens') finish = 'length';
            } else if (ev.type === 'error') {
              console.error('[llm-proxy] stream error', JSON.stringify(ev).slice(0, 300));
              throw new Error('anthropic stream error');
            }
          }
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          console.error('[llm-proxy] stream failed', String(err).slice(0, 200));
          if (!spoke && toolIndex < 0) emit(chunk({ content: FALLBACK[lang] }));
          finish = toolIndex >= 0 ? 'tool_calls' : 'stop';
        }
      } finally {
        if (!abort.signal.aborted) {
          emit(chunk({}, finish));
          if (body.stream_options?.include_usage)
            emit(
              sse({
                id,
                object: 'chat.completion.chunk',
                created,
                model,
                choices: [],
                usage: {
                  prompt_tokens: usage.input_tokens ?? 0,
                  completion_tokens: usage.output_tokens ?? 0,
                  cache_read_input_tokens: usage.cache_read_input_tokens ?? 0,
                  cache_creation_input_tokens: usage.cache_creation_input_tokens ?? 0,
                },
              }),
            );
          emit('data: [DONE]\n\n');
        }
        // Una línea por request, sin texto de la conversación.
        console.log(
          '[llm-proxy]',
          JSON.stringify({
            model,
            effort,
            first_text_ms: firstTextMs,
            total_ms: Date.now() - t0,
            input: usage.input_tokens,
            cache_read: usage.cache_read_input_tokens,
            cache_write: usage.cache_creation_input_tokens,
            output: usage.output_tokens,
            finish,
            retries,
            aborted: abort.signal.aborted,
          }),
        );
        try {
          controller.close();
        } catch {
          // ElevenLabs ya cerró la conexión.
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' },
  });
}
