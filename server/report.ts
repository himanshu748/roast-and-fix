import { Sentry } from "./sentry";
import { gemini, prefer } from "./gemini";
import { OPENUI_REPORT_PROMPT } from "./openuiPrompt";
import { firstToSpeak, type Marks, type Talk, type Usage } from "./stream";

/** How long a model may say nothing before a second one is asked as well. A healthy one speaks in 1 to 3 seconds. */
export const HEDGE_MS = 6_000;

export type ReportInput = { repoUrl: string; lang: "en" | "hi"; roast: unknown; checks: string };
export type Report = {
  text: string;
  usage: Usage;
  model: string;
  /** From the moment the report was asked for, including any wait on a model that never spoke. */
  firstWordMs: number;
  totalMs: number;
  marks: Marks;
  asked: number;
  /** False when every try broke off and the longest one was kept. */
  complete: boolean;
  /** How often it had to be written again. */
  restarts: number;
  traceId?: string;
};

/**
 * Second agent step: turn the finished roast into an OpenUI Lang report and
 * stream it. onChunk gets the full text so far; the caller throttles saves so
 * the browser renders the report while it is still being written.
 *
 * Sentry showed this stream sitting silent for over two minutes on one model. The first fix cut a
 * model off after 20 seconds, which still left the visitor looking at nothing for 20 seconds.
 */
export async function streamReport(
  input: ReportInput,
  onChunk: (textSoFar: string) => Promise<unknown>,
  { hedgeMs = HEDGE_MS, only, arm }: { hedgeMs?: number; only?: string[]; arm?: string } = {},
): Promise<Report> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const language = input.lang === "hi" ? "Hindi (Devanagari)" : "English";
  const noFix = (input.roast as { fix?: unknown } | null)?.fix ? "" : "\n\nNo fix shipped this time. Leave the Fix block out.";
  const user = `Language: ${language}\nRepo: ${input.repoUrl}\n\nRoast data (JSON):\n${JSON.stringify(input.roast).slice(0, 8000)}\n\nCheck output:\n${input.checks.slice(-3000)}${noFix}`;
  const body = {
    systemInstruction: { parts: [{ text: OPENUI_REPORT_PROMPT }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
    generationConfig: { temperature: 0.6 },
  };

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
        ...(arm ? { "roast.bench.arm": arm } : {}),
      },
    },
    async (span) => {
      const started = Date.now();
      const tried = new Set<string>();
      const usage: Usage = { input: 0, output: 0 };
      let asked = 0;
      let firstWordMs = 0;
      let best = "";
      let talk: Talk | undefined;
      let counted: Talk | undefined;
      let lastSave = 0;
      let complete = false;
      let restarts = 0;
      const save = async (raw: string, now = false) => {
        if (!now && Date.now() - lastSave < 350) return;
        lastSave = Date.now();
        await onChunk(clean(raw));
      };
      // A report that breaks off is written again, by a model that hasn't been asked if there is one and by
      // the same one if not. On Dec 27 the live experiment caught that second case: with everybody asked,
      // the visitor was left with a report that stopped in the middle of a word.
      for (let go = 0, whole = false; go < 3 && !whole; go++) {
        const broke = talk?.model;
        if (broke) tried.delete(broke);
        let stop = () => {};
        try {
          const won = await firstToSpeak((signal) => gemini(key, "streamGenerateContent", body, { tried, last: broke, signal, only }), { hedgeMs });
          talk = won.talk;
          stop = won.stop;
          asked += won.asked;
          firstWordMs ||= Date.now() - started;
          span.setAttributes({
            "gen_ai.request.model": talk.model,
            "gen_ai.response.model": talk.model,
            // The first word a visitor can read. Response headers and the first network chunk are
            // recorded apart from it, because that chunk can hold metadata and no text.
            "gen_ai.response.time_to_first_token": firstWordMs / 1000,
            // These three count from the winning model's own request, not from when the report was asked for.
            "roast.report.headers_ms": talk.marks.headers,
            "roast.report.first_chunk_ms": talk.marks.chunk,
            "roast.report.first_word_ms": talk.marks.word,
            "roast.report.hedged": asked > go + 1,
          });
          // What the visitor already has stays on screen until the new report has caught up with it.
          await talk.rest(async (text) => void (text.length > best.length && (await save(text))));
          whole = true;
          if (!only) prefer(talk.model);
        } catch (e) {
          if (!talk) throw e; // nobody ever spoke
          Sentry.captureException(e);
        } finally {
          stop();
        }
        if (whole || talk.sse.text.length > best.length) best = talk.sse.text;
        complete = whole;
        restarts = go;
        span.setAttributes({ "roast.report.complete": whole, "roast.report.restarts": go });
        if (talk !== counted) {
          usage.input += talk.sse.usage.input;
          usage.output += talk.sse.usage.output;
          counted = talk;
        }
      }
      await save(best, true);
      span.setAttributes({
        "roast.report.models_asked": [...tried].join(","),
        "gen_ai.usage.input_tokens": usage.input,
        "gen_ai.usage.output_tokens": usage.output,
        "gen_ai.response.finish_reasons": JSON.stringify([talk!.sse.finish || "unknown"]),
        "gen_ai.output.messages": JSON.stringify([{ role: "assistant", parts: [{ type: "text", content: best.slice(0, 2000) }] }]),
      });
      return {
        text: clean(best),
        usage,
        model: talk!.model,
        firstWordMs,
        totalMs: Date.now() - started,
        marks: talk!.marks,
        asked,
        complete,
        restarts,
        traceId: span.spanContext().traceId,
      };
    },
  );
}

/** Models sometimes wrap the program in a code fence; the renderer wants bare OpenUI Lang. */
function clean(t: string) {
  return t.replace(/^\s*```[a-z-]*\s*\n?/i, "").replace(/\n?```\s*$/, "");
}
