import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { check, gate, issue, tests } from "./schema";

/**
 * Accepts what people actually paste: owner/repo, github.com/owner/repo,
 * www., http(s)://, .git, a trailing slash, /tree/main/..., ?tab=... or #readme.
 * Returns the canonical https://github.com/owner/repo, or null.
 */
export function normalizeRepo(input: string): string | null {
  const s = input.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  const m = s.match(/^(?:github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[\/?#].*)?$/i);
  if (!m || m[2] === "." || m[2] === "..") return null;
  return `https://github.com/${m[1]}/${m[2]}`;
}
const MAX_ACTIVE_PER_USER = 2;
// The free tiers behind a roast (Gemini, Daytona, AssemblyAI) are shared by everyone,
// so each person gets a daily budget and the whole app has a ceiling on concurrent runs.
const MAX_PER_USER_PER_DAY = 8;
const MAX_ACTIVE_GLOBAL = 6;
// A repo roasted in the last day is served from that roast instead of burning quota again.
const REUSE_WINDOW_MS = 24 * 60 * 60_000;
// Goes up when a roast records more than before, so a repo can be roasted again to get it.
const PIPELINE = 2;
const STALE_MS = 15 * 60_000;

export const start = mutation({
  args: {
    repoUrl: v.string(),
    lang: v.optional(v.union(v.literal("en"), v.literal("hi"))),
    firstName: v.optional(v.string()),
  },
  handler: async (ctx, { repoUrl, lang, firstName }) => {
    const identity = await ctx.auth.getUserIdentity();
    // ConvexError, not Error: Convex hides plain Error messages in production as "Server Error".
    if (!identity) throw new ConvexError("Sign in to roast a repo.");
    const url = normalizeRepo(repoUrl);
    if (!url) throw new ConvexError("That doesn't look like a GitHub repo. Try owner/repo or https://github.com/owner/repo");
    const mine = await ctx.db
      .query("roasts")
      .withIndex("by_user", (q) => q.eq("userId", identity.subject))
      .collect();
    // A run killed by the action time limit never marks itself failed, so ignore stale ones.
    const now = Date.now();
    const active = mine.filter((r) => ["queued", "running"].includes(r.status) && now - r._creationTime < STALE_MS);
    if (active.length >= MAX_ACTIVE_PER_USER) {
      throw new ConvexError("Two roasts are already cooking. Wait for one to finish.");
    }
    if (mine.filter((r) => now - r._creationTime < 24 * 60 * 60_000).length >= MAX_PER_USER_PER_DAY) {
      throw new ConvexError(`That's ${MAX_PER_USER_PER_DAY} roasts today. The grill reopens for you tomorrow.`);
    }
    const lang0 = lang ?? "en";
    const recent = await ctx.db
      .query("roasts")
      .withIndex("by_repo", (q) => q.eq("repoUrl", url).gt("_creationTime", now - REUSE_WINDOW_MS))
      .order("desc")
      .collect();
    const reusable = recent.find((r) => (r.lang ?? "en") === lang0 && r.status !== "failed" && r.pipeline === PIPELINE);
    if (reusable) return reusable._id;
    const running = await ctx.db
      .query("roasts")
      .withIndex("by_status", (q) => q.eq("status", "running"))
      .collect();
    if (running.filter((r) => now - r._creationTime < STALE_MS).length >= MAX_ACTIVE_GLOBAL) {
      throw new ConvexError("The grill is full right now. Try again in a minute.");
    }
    const id = await ctx.db.insert("roasts", {
      userId: identity.subject,
      // First name only: the feed is public, so never store or show an email.
      // WorkOS access tokens carry no name claim, so the client passes the first name it already shows.
      userName: (identity.givenName ?? firstName ?? identity.name ?? "Someone").trim().split(/\s+/)[0].slice(0, 30) || "Someone",
      repoUrl: url,
      lang: lang0,
      pipeline: PIPELINE,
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
    // Failed runs stay reachable by link but don't clutter the public feed.
    const rows = (await ctx.db.query("roasts").order("desc").take(60)).filter((r) => r.status !== "failed").slice(0, 30);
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
      testsHeld: r.tests?.after?.exit === 0,
      proved: Boolean(r.check),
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
    tests: v.optional(tests),
    check: v.optional(check),
    refused: v.optional(v.array(v.string())),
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

/** Marks runs that died without reporting (action killed, deploy mid-run) as failed, so no page spins forever. */
export const reapStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - STALE_MS;
    for (const status of ["queued", "running"] as const) {
      const rows = await ctx.db
        .query("roasts")
        .withIndex("by_status", (q) => q.eq("status", status).lt("_creationTime", cutoff))
        .take(50);
      for (const r of rows) {
        await ctx.db.patch(r._id, {
          status: "failed",
          step: "Timed out",
          error: "This roast ran out of time. Try it again.",
          log: [...r.log, { at: Date.now(), msg: "Timed out" }].slice(-60),
        });
      }
    }
  },
});
