"use node";

import { internalAction } from "./_generated/server";
import { API, geminiModels } from "../server/gemini";

/** Times one tiny call per candidate model. Run it from the Convex dashboard. */
export const gemini = internalAction({
  args: {},
  handler: async () => {
    const key = process.env.GEMINI_API_KEY!;
    const out: string[] = [];
    for (const model of await geminiModels(key)) {
      const t = Date.now();
      try {
        const thinkingConfig = /^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" };
        const res = await fetch(`${API}/models/${model}:generateContent?key=${key}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Say hi" }] }], generationConfig: { thinkingConfig } }),
          signal: AbortSignal.timeout(40_000),
        });
        out.push(`${model}: ${res.status} in ${Date.now() - t}ms ${(await res.text()).slice(0, 160).replace(/\s+/g, " ")}`);
      } catch (e) {
        out.push(`${model}: ${(e as Error).message} after ${Date.now() - t}ms`);
      }
    }
    console.log(out.join("\n"));
    return out;
  },
});
