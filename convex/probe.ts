"use node";

import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { inOwnTrace, initSentry } from "../server/sentry";
import { usingGroq } from "../server/llm";
import { ROUNDS, VERSION } from "../server/experiment";
import { probeAgent, probeReport, type Arm, type Probe } from "../server/probe";

/** One round of the live experiment (server/probe.ts). Does nothing once enough rounds are in. */
export const round = internalAction({
  args: {},
  handler: async (ctx) => {
    // These rounds compare historical Gemini models; do not mix Groq results into their dataset.
    if (usingGroq()) return;
    for (const [suite, probe] of [["report", probeReport], ["agent", probeAgent]] as const) {
      const n: number = await ctx.runQuery(internal.numbers.rounds, { suite });
      if (n >= ROUNDS) continue;
      // Who goes first alternates, so a slow minute doesn't always land on the same side.
      const order: Arm[] = n % 2 ? ["now", "before"] : ["before", "now"];
      for (const arm of order) {
        await inOwnTrace(async () => {
          const Sentry = initSentry();
          await Sentry.startSpan({ op: "function", name: `probe ${suite}`, forceTransaction: true, attributes: { "roast.bench.arm": arm, "roast.bench.round": n + 1, "roast.bench.version": VERSION } }, async (span) => {
            let got: Probe | undefined;
            let error: string | undefined;
            try {
              got = await probe(arm);
            } catch (e) {
              error = (e as Error).message.slice(0, 200);
              Sentry.captureException(e);
            }
            await ctx.runMutation(internal.numbers.record, {
              suite,
              arm,
              version: VERSION,
              round: n + 1,
              ...(got ?? { model: "", ms: 0, input: 0, output: 0, traceId: span.spanContext().traceId }),
              error,
            });
          });
          await Sentry.flush(5000);
        });
      }
    }
  },
});
