const API = "https://generativelanguage.googleapis.com/v1beta";

let candidates: string[] | undefined;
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
export async function gemini(key: string, method: "generateContent" | "streamGenerateContent", body: unknown) {
  const list = await models(key);
  const order = sticky ? [sticky, ...list.filter((m) => m !== sticky)] : list;
  let last = "";
  for (const model of order) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const qs = method === "streamGenerateContent" ? "alt=sse&" : "";
      const res = await fetch(`${API}/models/${model}:${method}?${qs}key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        // A stuck request would otherwise hold the whole roast until Convex's 10 minute action limit.
        signal: AbortSignal.timeout(method === "streamGenerateContent" ? 120_000 : 60_000),
      });
      if (res.status !== 429 && res.status !== 503) {
        if (res.ok) sticky = model;
        return { res, model };
      }
      last = await res.text();
      const wait = Number(last.match(/"retryDelay":\s*"(\d+)s"/)?.[1] ?? NaN);
      const perDay = /PerDay|limit: 0\b/i.test(last);
      if (attempt === 0 && !perDay && wait > 0 && wait <= 20) {
        await sleep(wait * 1000 + 500);
        continue;
      }
      break;
    }
    if (sticky === model) sticky = undefined;
  }
  throw new Error(`Gemini quota is used up on every free model right now. Try again in a few minutes. (${last.slice(0, 160)})`);
}
