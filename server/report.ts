import { Sentry } from "./sentry";
import { pickModel } from "./agent";
import { OPENUI_REPORT_PROMPT } from "./openuiPrompt";

const API = "https://generativelanguage.googleapis.com/v1beta";

/**
 * Second agent step: turn the finished roast into an OpenUI Lang report and
 * stream it. onChunk gets the full text so far; the caller throttles saves so
 * the browser renders the report while it is still being written.
 */
export async function streamReport(
  input: { repoUrl: string; lang: "en" | "hi"; roast: unknown; checks: string },
  onChunk: (textSoFar: string) => Promise<unknown>,
): Promise<{ text: string; usage: { input: number; output: number } }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = await pickModel(key);
  const language = input.lang === "hi" ? "Hindi (Devanagari)" : "English";
  const user = `Language: ${language}\nRepo: ${input.repoUrl}\n\nRoast data (JSON):\n${JSON.stringify(input.roast).slice(0, 8000)}\n\nCheck output:\n${input.checks.slice(-3000)}`;

  return Sentry.startSpan(
    {
      op: "gen_ai.chat",
      name: `chat ${model}`,
      attributes: {
        "gen_ai.operation.name": "chat",
        "gen_ai.request.model": model,
        "gen_ai.provider.name": "gcp.gemini",
        "gen_ai.agent.name": "Roast and Fix report designer",
        "gen_ai.request.stream": true,
      },
    },
    async (span) => {
      const res = await fetch(`${API}/models/${model}:streamGenerateContent?alt=sse&key=${key}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: OPENUI_REPORT_PROMPT }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0.6 },
        }),
      });
      if (!res.ok || !res.body) throw new Error(`Gemini stream ${res.status}: ${(await res.text()).slice(0, 300)}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let text = "";
      const usage = { input: 0, output: 0 };
      let lastSave = 0;
      for (;;) {
        const { done, value } = await reader.read();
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
