"use node";

import { internalAction } from "./_generated/server";
import { API, geminiModels } from "../server/gemini";
import { entireConfigured, entireRepo, entireToken } from "../server/entire";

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

/** Says which Entire settings are present and whether sign-in and repo lookup work. Never returns values. */
export const entire = internalAction({
  args: {},
  handler: async () => {
    const names = ["ENTIRE_SA_SECRET", "ENTIRE_SA_ID", "ENTIRE_PROJECT", "ENTIRE_REPO", "ENTIRE_ORG"];
    const out: string[] = names.map((n) => `${n}: ${process.env[n] ? `set (${process.env[n]!.trim().length} chars)` : "MISSING or empty"}`);
    out.push(`secret looks like ent_svc_: ${/^ent_svc_/.test(process.env.ENTIRE_SA_SECRET ?? "")}`);
    out.push(`configured: ${entireConfigured()}`);
    try {
      const token = await entireToken();
      out.push("token: ok");
      const repo = await entireRepo(token);
      out.push(`repo: ok (${repo.repoId ? "id found" : "no id"})`);
    } catch (e) {
      out.push(`error: ${(e as Error).message.slice(0, 300)}`);
    }
    console.log(out.join("\n"));
    return out;
  },
});
