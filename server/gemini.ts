export const API = "https://generativelanguage.googleapis.com/v1beta";

let candidates: string[] | undefined;
export const geminiModels = (key: string) => models(key);
let sticky: string | undefined;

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
  const rank = (n: string) => (/lite/i.test(n) ? 1 : 0) + (/preview/i.test(n) ? 2 : 0);
  names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, undefined, { numeric: true }));
  if (!names.length) throw new Error("No Gemini Flash model available for this key");
  candidates = names.slice(0, 6);
  return candidates;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POSTs to Gemini, falling back to the next model on a 429. Free-tier quotas are
 * per model, so one exhausted (or zero-quota) model shouldn't sink the roast.
 * A short per-minute limit is waited out once before moving on.
 */
/** Thinking off or low: the roast needs speed, not deep reasoning. 2.5 takes a budget, 3.x a level. */
function withThinking(model: string, body: any, on: boolean) {
  if (!on) return body;
  const thinkingConfig = /^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" };
  return { ...body, generationConfig: { ...(body.generationConfig ?? {}), thinkingConfig } };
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
  note: (msg: string) => unknown = () => {},
) {
  const list = await models(key);
  const order = sticky ? [sticky, ...list.filter((m) => m !== sticky)] : list;
  let last = "";
  for (const model of order) {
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
          signal: AbortSignal.timeout(method === "streamGenerateContent" ? 120_000 : 75_000),
        });
      } catch (e) {
        last = `${model}: ${(e as Error).message}`;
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
      if (res.status !== 429 && res.status < 500) {
        if (res.ok) sticky = model;
        return { res, model };
      }
      last = await res.text();
      console.warn("gemini", model, res.status, last.slice(0, 300));
      const wait = Number(last.match(/"retryDelay":\s*"(\d+)s"/)?.[1] ?? NaN);
      const perDay = /PerDay|limit: 0\b/i.test(last);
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
