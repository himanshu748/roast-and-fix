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

export default defineSchema({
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
    audioId: v.optional(v.id("_storage")),
    trailNumber: v.optional(v.number()),
    trailUrl: v.optional(v.string()),
    mergeable: v.optional(v.boolean()),
    gates: v.optional(v.array(gate)),
    tokens: v.optional(v.object({ input: v.number(), output: v.number() })),
    model: v.optional(v.string()),
    error: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_status", ["status"])
    .index("by_repo", ["repoUrl"]),
});
