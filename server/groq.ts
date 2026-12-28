import type { GeminiOptions } from "./gemini";

export const GROQ_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const API = "https://api.groq.com/openai/v1/chat/completions";

/** Translate only the existing local-tool and text contract; no hosted tools are enabled. */
function schema(value: any): any {
  if (Array.isArray(value)) return value.map(schema);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "type" && typeof v === "string" ? v.toLowerCase() : schema(v)]));
  return value;
}
export function requestBody(model: string, body: any, stream: boolean) {
  const messages: any[] = [];
  const system = body.systemInstruction?.parts?.map((p: any) => p.text ?? "").join("\n");
  if (system) messages.push({ role: "system", content: system });
  let pending: { name: string; id: string }[] = [];
  for (const [i, turn] of (body.contents ?? []).entries()) {
    const content = turn.parts.map((p: any) => p.text ?? "").join("\n");
    const calls = turn.parts.filter((p: any) => p.functionCall);
    if (turn.role === "model") {
      pending = calls.map((p: any, j: number) => ({ name: p.functionCall.name, id: p.functionCall.id ?? `call_${i}_${j}` }));
      messages.push({ role: "assistant", content: content || null, ...(calls.length ? { tool_calls: calls.map((p: any, j: number) => ({ id: pending[j].id, type: "function", function: { name: pending[j].name, arguments: JSON.stringify(p.functionCall.args ?? {}) } })) } : {}) });
    } else {
      for (const p of turn.parts.filter((p: any) => p.functionResponse)) {
        const index = pending.findIndex((c) => c.name === p.functionResponse.name);
        if (index < 0) throw new Error("Unmatched tool response");
        const [{ id }] = pending.splice(index, 1);
        messages.push({ role: "tool", tool_call_id: id, content: JSON.stringify(p.functionResponse.response) });
      }
      if (content) messages.push({ role: "user", content });
    }
  }
  const cfg = body.toolConfig?.functionCallingConfig;
  const declarations = body.tools?.flatMap((t: any) => t.functionDeclarations ?? []) ?? [];
  // Preserve the original allowed function list, even if a model ignores a tool-choice hint.
  const tools = declarations.filter((t: any) => !cfg?.allowedFunctionNames || cfg.allowedFunctionNames.includes(t.name)).map((t: any) => ({ type: "function", function: { ...t, parameters: schema(t.parameters) } }));
  const tool_choice = cfg?.mode === "ANY" ? (tools.length === 1 ? { type: "function", function: { name: tools[0].function.name } } : "required") : "auto";
  return { model, messages, stream, temperature: body.generationConfig?.temperature ?? 0.6, max_completion_tokens: 4096,
    ...(model.startsWith("openai/gpt-oss-") ? { reasoning_effort: "low" } : {}),
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    ...(tools.length ? { tools, tool_choice, parallel_tool_calls: false } : {}) };
}
const usage = (u: any) => u ? { promptTokenCount: u.prompt_tokens, candidatesTokenCount: u.completion_tokens } : undefined;
const finish = (f: string) => f === "stop" || f === "tool_calls" ? "STOP" : f === "length" ? "MAX_TOKENS" : f;
function normalise(json: any) {
  const c = json.choices?.[0];
  const parts: any[] = [];
  if (c?.message?.content) parts.push({ text: c.message.content });
  for (const t of c?.message?.tool_calls ?? []) {
    const args = JSON.parse(t.function.arguments);
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Invalid tool arguments");
    parts.push({ functionCall: { name: t.function.name, id: t.id, args } });
  }
  return { modelVersion: json.model, candidates: [{ content: { parts }, finishReason: finish(c?.finish_reason) }], usageMetadata: usage(json.usage) };
}
/** Convert streaming deltas to the existing internal report event contract; preserve completion reason and usage. */
function adaptStream(body: ReadableStream<Uint8Array>) {
  let buf = "";
  const dec = new TextDecoder(), enc = new TextEncoder();
  function consume(line: string, out: TransformStreamDefaultController<Uint8Array>) {
    if (!line.startsWith("data:")) return;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") return;
    const j = JSON.parse(raw);
    if (j.error) throw new Error("Groq stream failed");
    const c = j.choices?.[0];
    const event = { candidates: c ? [{ content: { parts: c.delta?.content ? [{ text: c.delta.content }] : [] }, finishReason: c.finish_reason ? finish(c.finish_reason) : undefined }] : [], usageMetadata: usage(j.usage ?? j.x_groq?.usage) };
    out.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`));
  }
  return body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) { buf += dec.decode(chunk, {stream: true}); let n; while ((n = buf.indexOf("\n")) >= 0) { consume(buf.slice(0, n).trim(), out); buf = buf.slice(n + 1); } },
    flush(out) { consume((buf + dec.decode()).trim(), out); },
  }));
}
export async function groq(key: string, method: "generateContent" | "streamGenerateContent", body: any, { tried, last: backup, only, signal, note = () => {} }: GeminiOptions = {}) {
  const models = (only ?? (process.env.GROQ_MODEL ? [process.env.GROQ_MODEL] : GROQ_MODELS)).filter((m) => !tried?.has(m));
  if (backup && models.includes(backup)) models.push(...models.splice(models.indexOf(backup), 1));
  const stream = method === "streamGenerateContent";
  let last = "No available model";
  for (const model of models) {
    if (tried?.has(model)) continue;
    tried?.add(model);
    let res: Response;
    try {
      res = await fetch(API, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(requestBody(model, body, stream)), signal: AbortSignal.any([AbortSignal.timeout(stream ? 150_000 : 90_000), ...(signal ? [signal] : [])]) });
    } catch (e) {
      if (signal?.aborted) throw e;
      last = "Connection timeout"; await note(`${model} is slow right now, switching models`); continue;
    }
    if (res.status === 429 || res.status >= 500 || res.status === 404) {
      last = `HTTP ${res.status}`; await res.body?.cancel(); await note(`${model} is busy, switching models`); continue;
    }
    if (!res.ok) {
      // Groq can return HTTP 400 when a model generates an invalid tool call.
      // Only retry this model-specific failure, not a malformed request or credential error.
      if (res.status === 400 && !stream && body.tools?.length) {
        const payload = await res.json().catch(() => null) as any;
        const detail = payload?.error;
        if (detail && (typeof detail.failed_generation === "string" || detail.code === "tool_use_failed")) {
          last = "Invalid generated tool call";
          await note(`${model} returned an invalid tool call, switching models`);
          continue;
        }
      } else await res.body?.cancel();
      return { res: new Response(`Groq HTTP ${res.status}`, { status: res.status }), model };
    }
    if (stream && res.body) return { res: new Response(adaptStream(res.body)), model };
    return { res: Response.json(normalise(await res.json())), model };
  }
  throw new Error(`Groq is busy or out of available quota (${last}). Try again in a few minutes.`);
}
