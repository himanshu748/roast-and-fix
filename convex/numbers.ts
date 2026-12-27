import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { probeFields } from "./schema";
import { percentile } from "../server/percentile";
import { ROUNDS, VERSION } from "../server/experiment";

export const record = internalMutation({
  args: probeFields,
  handler: async (ctx, probe) => void (await ctx.db.insert("probes", probe)),
});

/** Finished rounds: the lower of the two sides, so a round that died halfway is run again. */
export const rounds = internalQuery({
  args: { suite: v.union(v.literal("report"), v.literal("agent")) },
  handler: async (ctx, { suite }) => {
    const rows = await ctx.db.query("probes").withIndex("by_suite", (q) => q.eq("suite", suite)).collect();
    const n = (arm: string) => rows.filter((r) => r.arm === arm && r.version === VERSION).length;
    return Math.min(n("before"), n("now"));
  },
});

const spread = (ms: number[]) => (ms.length ? { n: ms.length, median: percentile(ms, 50), p95: percentile(ms, 95), worst: Math.max(...ms) } : null);

/** Everything on the numbers page: the experiment, probe by probe, and how real roasts have gone. */
export const get = query({
  args: {},
  handler: async (ctx) => {
    const probes = (await ctx.db.query("probes").order("desc").take(400)).reverse().filter((p) => p.version === VERSION);
    const side = (suite: string, arm: string) => probes.filter((p) => p.suite === suite && p.arm === arm);
    const report = (arm: string) => {
      const rows = side("report", arm);
      // A report that never got finished is a failure, however quickly it began.
      const ok = rows.filter((r) => !r.error && r.whole !== false);
      return {
        tried: rows.length,
        failed: rows.length - ok.length,
        rewritten: rows.filter((r) => r.restarts).length,
        second: rows.filter((r) => (r.asked ?? 1) > 1).length,
        tokens: ok.length ? percentile(ok.map((r) => r.input + r.output), 50) : 0,
        firstWord: spread(ok.map((r) => r.firstWordMs ?? 0)),
        done: spread(ok.map((r) => r.ms)),
        dots: ok.map((r) => ({ ms: r.firstWordMs ?? 0, model: r.model, asked: r.asked ?? 1, trace: r.traceId ?? null, round: r.round })),
      };
    };
    const agent = (arm: string) => {
      const rows = side("agent", arm);
      const ok = rows.filter((r) => !r.error);
      const sum = (f: (r: (typeof ok)[number]) => number) => ok.reduce((n, r) => n + f(r), 0);
      return {
        tried: rows.length,
        failed: rows.length - ok.length,
        turns: sum((r) => r.turns ?? 0),
        repeats: sum((r) => r.repeats ?? 0),
        tokens: ok.length ? percentile(ok.map((r) => r.input + r.output), 50) : 0,
        ms: spread(ok.map((r) => r.ms)),
        dots: ok.map((r) => ({ turns: r.turns ?? 0, repeats: r.repeats ?? 0, trace: r.traceId ?? null, round: r.round })),
      };
    };
    const roasts = await ctx.db.query("roasts").order("desc").take(200);
    const over = roasts.filter((r) => r.status === "done" || r.status === "failed");
    const timed = roasts.flatMap((r) => (r.timing ? [r.timing.firstWordMs] : []));
    return {
      planned: ROUNDS,
      report: { before: report("before"), now: report("now") },
      agent: { before: agent("before"), now: agent("now") },
      runs: {
        total: over.length,
        failed: over.filter((r) => r.status === "failed").length,
        fixed: over.filter((r) => r.fixDiff).length,
        refused: over.reduce((n, r) => n + (r.refused?.length ?? 0), 0),
        proved: over.filter((r) => r.check).length,
        tokens: over.some((r) => r.tokens) ? percentile(over.flatMap((r) => (r.tokens ? [r.tokens.input + r.tokens.output] : [])), 50) : null,
        firstWord: spread(timed),
      },
    };
  },
});
