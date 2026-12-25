import { Sentry } from "./sentry";
import { gemini } from "./gemini";
import { OPENUI_REPORT_PROMPT } from "./openuiPrompt";


/**
 * Second agent step: turn the finished roast into an OpenUI Lang report and
 * stream it. onChunk gets the full text so far; the caller throttles saves so
 * the browser renders the report while it is still being written.
 */
const FIRST_CHUNK_MS = 20_000;

export async function streamReport(
  input: { repoUrl: string; lang: "en" | "hi"; roast: unknown; checks: string },
  onChunk: (textSoFar: string) => Promise<unknown>,
): Promise<{ text: string; usage: { input: number; output: number } }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const language = input.lang === "hi" ? "Hindi (Devanagari)" : "English";
  const noFix = (input.roast as { fix?: unknown } | null)?.fix ? "" : "\n\nNo fix shipped this time. Leave the Fix block out.";
  const user = `Language: ${language}\nRepo: ${input.repoUrl}\n\nRoast data (JSON):\n${JSON.stringify(input.roast).slice(0, 8000)}\n\nCheck output:\n${input.checks.slice(-3000)}${noFix}`;

  return Sentry.startSpan(
    {
      op: "gen_ai.chat",
      name: "chat report",
      attributes: {
        "gen_ai.operation.name": "chat",
        "gen_ai.provider.name": "gcp.gemini",
        "gen_ai.agent.name": "Roast and Fix report designer",
        "gen_ai.request.stream": true,
        "gen_ai.input.messages": JSON.stringify([{ role: "user", parts: [{ type: "text", content: user.slice(0, 2000) }] }]),
      },
    },
    async (span) => {
      // Sentry showed this stream sitting silent for 2+ minutes on one model and then dumping all
      // 313 tokens at once (55s on average, 2.14 min at worst). A model that hasn't answered or said
      // a word in FIRST_CHUNK_MS is dropped for the next one instead of holding the report hostage.
      // The first version only timed the body; the Dec 21 trace showed the wait was in the headers.
      const started = Date.now();
      const slow: string[] = [];
      let model = "";
      let reader!: ReadableStreamDefaultReader<Uint8Array>;
      let first: ReadableStreamReadResult<Uint8Array> | undefined;
      for (let attempt = 0; attempt < 3 && !first; attempt++) {
        const body = {
          systemInstruction: { parts: [{ text: OPENUI_REPORT_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0.6 },
        };
        // If skipping the slow ones leaves no model, a slow answer still beats no report.
        // gemini() drops a model whose headers take longer than FIRST_CHUNK_MS and says so here.
        const noteSlow = (msg: string) => {
          const m = msg.match(/^(\S+) is slow/);
          if (m && !slow.includes(m[1])) slow.push(m[1]);
        };
        const call = await gemini(key, "streamGenerateContent", body, noteSlow, slow, FIRST_CHUNK_MS).catch((e) =>
          slow.length ? gemini(key, "streamGenerateContent", body) : Promise.reject(e),
        );
        model = call.model;
        const res = call.res;
        if (!res.ok || !res.body) throw new Error(`Gemini stream ${res.status}: ${(await res.text()).slice(0, 300)}`);
        reader = res.body.getReader();
        const timer = new Promise<"slow">((r) => setTimeout(() => r("slow"), FIRST_CHUNK_MS));
        const got = await Promise.race([reader.read(), timer]);
        if (got === "slow" && attempt < 2) {
          slow.push(model);
          reader.cancel().catch(() => {});
          continue;
        }
        first = got === "slow" ? await reader.read() : got;
      }
      span.setAttributes({
        "gen_ai.request.model": model,
        "gen_ai.response.model": model,
        "gen_ai.response.time_to_first_token": (Date.now() - started) / 1000,
        "roast.report.skipped_slow_models": slow.join(",") || "none",
      });

      const decoder = new TextDecoder();
      let buf = "";
      let text = "";
      const usage = { input: 0, output: 0 };
      let lastSave = 0;
      for (let chunk = first!; ; chunk = await reader.read()) {
        const { done, value } = chunk;
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const json = JSON.parse(line.slice(5));
          for (const p of json.candidates?.[0]?.content?.parts ?? []) if (p.text && !p.thought) text += p.text;
          if (json.usageMetadata) {
            usage.input = json.usageMetadata.promptTokenCount ?? usage.input;
            usage.output = (json.usageMetadata.candidatesTokenCount ?? 0) + (json.usageMetadata.thoughtsTokenCount ?? 0);
          }
        }
        if (Date.now() - lastSave > 350) {
          lastSave = Date.now();
          await onChunk(clean(text));
        }
      }
      text = clean(text);
      await onChunk(text);
      span.setAttributes({
        "gen_ai.usage.input_tokens": usage.input,
        "gen_ai.usage.output_tokens": usage.output,
        "gen_ai.output.messages": JSON.stringify([{ role: "assistant", parts: [{ type: "text", content: text.slice(0, 2000) }] }]),
      });
      return { text, usage };
    },
  );
}

/** Models sometimes wrap the program in a code fence; the renderer wants bare OpenUI Lang. */
function clean(t: string) {
  return t.replace(/^\s*```[a-z-]*\s*\n?/i, "").replace(/\n?```\s*$/, "");
}
