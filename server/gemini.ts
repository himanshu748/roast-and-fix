export const API = "https://generativelanguage.googleapis.com/v1beta";

let candidates: string[] | undefined;
export const geminiModels = (key: string) => models(key);
let sticky: string | undefined;
/** Models whose free daily quota is gone (or zero); skipped until the server restarts. */
const dead = new Set<string>();

/** Free-tier friendly models, best first: Flash, then Flash-Lite. GEMINI_MODEL pins one. */
async function models(key: string): Promise<string[]> {
  if (process.env.GEMINI_MODEL) return [process.env.GEMINI_MODEL];
  if (candidates) return candidates;
  const res = await fetch(`${API}/models?pageSize=200&key=${key}`);
  if (!res.ok) throw new Error(`Gemini list models ${res.status}`);
  const { models = [] } = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const names = models
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /flash/i.test(n) && !/(image|tts|audio|live|embed|exp|thinking)/i.test(n));
  // Measured on the free tier (Dec 18): the "-latest" aliases answer in seconds, while the
  // newest numbered previews either have no free quota or think for minutes per call.
  const preferred = [/^gemini-flash-latest$/, /^gemini-flash-lite-latest$/, /^gemini-3\.5-flash-lite$/, /^gemini-3\.6-flash$/];
  const rank = (n: string) => {
    const i = preferred.findIndex((r) => r.test(n));
    return i >= 0 ? i : 10 + (/lite/i.test(n) ? 1 : 0) + (/preview|omni/i.test(n) ? 2 : 0);
  };
  names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
  if (!names.length) throw new Error("No Gemini Flash model available for this key");
  candidates = names.slice(0, 6);
  return candidates;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Thinking off or low: the roast needs speed, not deep reasoning. 2.5 takes a budget, 3.x a level. */
function withThinking(model: string, body: any, on: boolean) {
  if (!on) return body;
  const thinkingConfig = /^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" };
  return { ...body, generationConfig: { ...(body.generationConfig ?? {}), thinkingConfig } };
}

export type GeminiOptions = {
  /** Hears about a model that is busy or slow, in words a visitor can read. */
  note?: (msg: string) => unknown;
  /** Models already being asked. Each one asked here is added, so two calls side by side never ask the same model. */
  tried?: Set<string>;
  /** Asked only when nobody else is left: a model that already broke off once on this answer. */
  last?: string;
  /** Cancels the request and its body. */
  signal?: AbortSignal;
  /** Ask only these, in this order, and leave the remembered fast model alone. For controlled experiments. */
  only?: string[];
};

/** Remembers the model that answered, so the next call asks it first. */
export function prefer(model: string) {
  sticky = model;
}

/**
 * POSTs to Gemini, falling back to the next model on a 429, a 5xx or a timeout.
 * Free-tier quotas are per model, so one exhausted, slow or zero-quota model
 * shouldn't sink the roast. A short per-minute limit is waited out once first.
 */
export async function gemini(
  key: string,
  method: "generateContent" | "streamGenerateContent",
  body: any,
  { note = () => {}, tried, last: backup, signal, only }: GeminiOptions = {},
) {
  const live = (only ?? (await models(key))).filter((m) => !dead.has(m) && !tried?.has(m));
  const order = !only && sticky && live.includes(sticky) ? [sticky, ...live.filter((m) => m !== sticky)] : live;
  if (backup && order.includes(backup)) order.push(...order.splice(order.indexOf(backup), 1));
  let last = "";

  // Free-tier latency swings from 2 seconds to over a minute per model. With no model known to be
  // fast yet, ask the top two at once and keep whichever answers first; the loser is cancelled.
  if (!only && !sticky && method === "generateContent" && order.length >= 2) {
    const pair = order.slice(0, 2);
    const ctrls = pair.map(() => new AbortController());
    const tries = pair.map(async (model, i) => {
      const res = await fetch(`${API}/models/${model}:${method}?key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withThinking(model, body, true)),
        signal: AbortSignal.any([ctrls[i].signal, AbortSignal.timeout(90_000)]),
      });
      if (!res.ok) {
        const text = await res.text();
        if (res.status === 404 || res.status === 403 || /PerDay|limit: 0\b/i.test(text)) dead.add(model);
        throw new Error(`${model} ${res.status}: ${text.slice(0, 160)}`);
      }
      return { res, model };
    });
    try {
      const win = await Promise.any(tries);
      pair.forEach((m, i) => m !== win.model && ctrls[i].abort());
      sticky = win.model;
      return win;
    } catch (e) {
      last = String((e as AggregateError).errors?.[0]?.message ?? e);
      console.warn("gemini race", last);
      await note("The first two models are busy, trying the others");
    }
  }

  for (const model of order) {
    if (tried?.has(model)) continue; // another call took it while this one was waiting
    tried?.add(model);
    let thinking = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      const qs = method === "streamGenerateContent" ? "alt=sse&" : "";
      let res: Response;
      try {
        res = await fetch(`${API}/models/${model}:${method}?${qs}key=${key}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(withThinking(model, body, thinking)),
          // A stuck request would otherwise hold the whole roast until Convex's 10 minute action limit.
          signal: AbortSignal.any([AbortSignal.timeout(method === "streamGenerateContent" ? 150_000 : 90_000), ...(signal ? [signal] : [])]),
        });
      } catch (e) {
        if (signal?.aborted) throw e; // the caller has its answer from another model
        last = `${model}: ${(e as Error).message}`;
        if (sticky === model) sticky = undefined;
        console.warn("gemini", last);
        await note(`${model} is slow right now, switching models`);
        break; // timeout or network error: try the next model
      }
      if (res.status === 400 && thinking) {
        const text = await res.text();
        if (/thinking/i.test(text)) {
          thinking = false; // this model rejects the thinking setting; resend without it
          continue;
        }
        return { res: new Response(text, { status: 400 }), model };
      }
      if (res.status === 404 || res.status === 403) {
        // Retired or not offered to this key: never ask it again.
        last = await res.text();
        console.warn("gemini", model, res.status, last.slice(0, 200));
        dead.add(model);
        break;
      }
      if (res.status !== 429 && res.status < 500) {
        // Headers aren't an answer: a stream earns this when it says its first word (see firstToSpeak).
        if (res.ok && !only && method === "generateContent") sticky = model;
        return { res, model };
      }
      last = await res.text();
      console.warn("gemini", model, res.status, last.slice(0, 300));
      const wait = Number(last.match(/"retryDelay":\s*"(\d+)s"/)?.[1] ?? NaN);
      const perDay = /PerDay|limit: 0\b/i.test(last);
      if (perDay) dead.add(model);
      if (attempt === 0 && res.status === 429 && !perDay && wait > 0 && wait <= 20) {
        await sleep(wait * 1000 + 500);
        continue;
      }
      await note(`${model} is busy, switching models`);
      break;
    }
    if (sticky === model) sticky = undefined;
  }
  throw new Error(`Gemini is busy or out of free quota on every model right now. Try again in a few minutes. (${last.slice(0, 160)})`);
}
