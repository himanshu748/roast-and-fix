import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const issue = v.object({
  title: v.string(),
  severity: v.string(),
  file: v.optional(v.string()),
});

export const gate = v.object({
  key: v.string(),
  type: v.string(),
  status: v.string(),
  outcome: v.optional(v.string()),
  findings: v.optional(v.number()),
  rationale: v.optional(v.string()),
});

export const testRun = v.object({
  exit: v.number(),
  ms: v.number(),
  passed: v.optional(v.number()),
  failed: v.optional(v.number()),
});

/** The repo's own tests, run in the sandbox before the agent's fix and again after it. */
export const tests = v.object({
  command: v.optional(v.string()),
  before: v.optional(testRun),
  after: v.optional(testRun),
  note: v.optional(v.string()),
});

/** A script the agent wrote that failed on the old code and passed on the fixed code. */
export const check = v.object({ runtime: v.union(v.literal("node"), v.literal("python")), code: v.string() });

/** One side of one round of the live experiment (server/probe.ts). */
export const probeFields = {
  suite: v.union(v.literal("report"), v.literal("agent")),
  arm: v.union(v.literal("before"), v.literal("now")),
  /** Which version of the experiment (server/experiment.ts). */
  version: v.optional(v.number()),
  round: v.number(),
  model: v.string(),
  ms: v.number(),
  firstWordMs: v.optional(v.number()),
  asked: v.optional(v.number()),
  /** False when the report was still unfinished after every try. */
  whole: v.optional(v.boolean()),
  restarts: v.optional(v.number()),
  turns: v.optional(v.number()),
  repeats: v.optional(v.number()),
  input: v.number(),
  output: v.number(),
  traceId: v.optional(v.string()),
  error: v.optional(v.string()),
};

/** How long the visitor waited for the report's first words, and which Sentry trace says so. */
export const timing = v.object({ firstWordMs: v.number(), reportMs: v.number(), asked: v.number(), model: v.string() });

export default defineSchema({
  probes: defineTable(probeFields).index("by_suite", ["suite"]),
  roasts: defineTable({
    userId: v.string(),
    userName: v.string(),
    repoUrl: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("reviewing"),
      v.literal("done"),
      v.literal("failed"),
    ),
    lang: v.optional(v.union(v.literal("en"), v.literal("hi"))),
    /** Which pipeline made this roast, so an older one is never served again as if it were new. */
    pipeline: v.optional(v.number()),
    step: v.string(),
    log: v.array(v.object({ at: v.number(), msg: v.string() })),
    verdict: v.optional(v.string()),
    score: v.optional(v.number()),
    roastText: v.optional(v.string()),
    roastHindi: v.optional(v.string()),
    report: v.optional(v.string()),
    reportDone: v.optional(v.boolean()),
    issues: v.optional(v.array(issue)),
    fixPath: v.optional(v.string()),
    fixExplanation: v.optional(v.string()),
    fixDiff: v.optional(v.string()),
    tests: v.optional(tests),
    check: v.optional(check),
    /** Why earlier fixes in this run were turned down. */
    refused: v.optional(v.array(v.string())),
    /** Only on runs from before Dec 27, when the roast was also read out loud. Nothing reads or writes it now. */
    audioId: v.optional(v.id("_storage")),
    trailNumber: v.optional(v.number()),
    trailUrl: v.optional(v.string()),
    mergeable: v.optional(v.boolean()),
    gates: v.optional(v.array(gate)),
    tokens: v.optional(v.object({ input: v.number(), output: v.number() })),
    model: v.optional(v.string()),
    timing: v.optional(timing),
    /** Sentry traces of the two actions behind a run. */
    traces: v.optional(v.object({ roast: v.optional(v.string()), report: v.optional(v.string()) })),
    error: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_status", ["status"])
    .index("by_repo", ["repoUrl"]),
});
