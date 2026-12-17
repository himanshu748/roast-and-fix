import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { gate, issue } from "./schema";

const GITHUB_REPO = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/;
const MAX_ACTIVE_PER_USER = 2;

export const start = mutation({
  args: { repoUrl: v.string(), lang: v.optional(v.union(v.literal("en"), v.literal("hi"))) },
  handler: async (ctx, { repoUrl, lang }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Sign in to roast a repo.");
    const url = repoUrl.trim().replace(/\.git$/, "").replace(/\/$/, "");
    if (!GITHUB_REPO.test(url)) {
      throw new Error("Paste a public GitHub repo URL, like https://github.com/owner/repo");
    }
    const mine = await ctx.db
      .query("roasts")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .collect();
    const active = mine.filter((r) => ["queued", "running"].includes(r.status));
    if (active.length >= MAX_ACTIVE_PER_USER) {
      throw new Error("Two roasts are already cooking. Wait for one to finish.");
    }
    const id = await ctx.db.insert("roasts", {
      userId: identity.subject,
      // First name only: the feed is public, so never store or show an email.
      userName: identity.givenName ?? identity.name?.split(" ")[0] ?? "A builder",
      repoUrl: url,
      lang: lang ?? "en",
      status: "queued",
      step: "Queued",
      log: [{ at: Date.now(), msg: "Roast queued" }],
    });
    await ctx.scheduler.runAfter(0, internal.pipeline.run, { roastId: id });
    return id;
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("roasts").order("desc").take(30);
    return rows.map((r) => ({
      _id: r._id,
      _creationTime: r._creationTime,
      repoUrl: r.repoUrl,
      userName: r.userName,
      status: r.status,
      step: r.step,
      verdict: r.verdict,
      score: r.score,
      lang: r.lang,
      mergeable: r.mergeable,
    }));
  },
});

export const get = query({
  args: { id: v.id("roasts") },
  handler: async (ctx, { id }) => {
    const r = await ctx.db.get("roasts", id);
    if (!r) return null;
    const audioUrl = r.audioId ? await ctx.storage.getUrl(r.audioId) : null;
    return { ...r, audioUrl };
  },
});

export const getInternal = internalQuery({
  args: { id: v.id("roasts") },
  handler: async (ctx, { id }) => ctx.db.get("roasts", id),
});

export const progress = internalMutation({
  args: {
    id: v.id("roasts"),
    step: v.string(),
    status: v.optional(
      v.union(
        v.literal("running"),
        v.literal("reviewing"),
        v.literal("done"),
        v.literal("failed"),
      ),
    ),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { id, step, status, error }) => {
    const r = await ctx.db.get("roasts", id);
    if (!r) return;
    const log = [...r.log, { at: Date.now(), msg: step }].slice(-60);
    await ctx.db.patch("roasts", id, {
      step,
      log,
      ...(status ? { status } : {}),
      ...(error ? { error } : {}),
    });
  },
});

export const saveRoast = internalMutation({
  args: {
    id: v.id("roasts"),
    verdict: v.string(),
    score: v.number(),
    roastText: v.string(),
    roastHindi: v.optional(v.string()),
    issues: v.array(issue),
    fixPath: v.optional(v.string()),
    fixExplanation: v.optional(v.string()),
    fixDiff: v.optional(v.string()),
    tokens: v.object({ input: v.number(), output: v.number() }),
    model: v.string(),
  },
  handler: async (ctx, { id, ...rest }) => {
    await ctx.db.patch("roasts", id, rest);
  },
});

export const saveReport = internalMutation({
  args: { id: v.id("roasts"), report: v.string(), reportDone: v.boolean() },
  handler: async (ctx, { id, report, reportDone }) => {
    await ctx.db.patch("roasts", id, { report: report.slice(0, 20000), reportDone });
  },
});

export const saveAudio = internalMutation({
  args: { id: v.id("roasts"), audioId: v.id("_storage") },
  handler: async (ctx, { id, audioId }) => {
    await ctx.db.patch("roasts", id, { audioId });
  },
});

export const saveTrail = internalMutation({
  args: {
    id: v.id("roasts"),
    trailNumber: v.optional(v.number()),
    trailUrl: v.optional(v.string()),
    mergeable: v.optional(v.boolean()),
    gates: v.optional(v.array(gate)),
  },
  handler: async (ctx, { id, ...rest }) => {
    const patch = Object.fromEntries(
      Object.entries(rest).filter(([, val]) => val !== undefined),
    );
    await ctx.db.patch("roasts", id, patch);
  },
});
