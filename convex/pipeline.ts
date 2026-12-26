"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { initSentry, inOwnTrace } from "../server/sentry";
import { RoastSandbox, WORKDIR } from "../server/sandbox";
import { roastRepo, scrubPeople, writeCheck } from "../server/agent";
import { tidyExplanation } from "../server/explain";
import { PREPARE, baseline, canProve, redToGreen, testKind, tryFix, type Tried } from "../server/proof";
import { speak } from "../server/tts";
import { streamReport } from "../server/report";
import {
  createChange,
  entireConfigured,
  entireRepo,
  entireToken,
  gitAuthEnv,
  mergeability,
} from "../server/entire";

/** Hands the agent the files it would read first anyway, so it needs fewer slow model turns. */
const CONTEXT = `set +e
echo "== files"; git ls-files | head -200
show() { echo "== $1"; head -c "$2" "$1"; echo; n=$(wc -c < "$1"); [ "$n" -gt "$2" ] && echo "[cut by the tool at $2 of $n characters: the file continues, this is not a bug in the repo]"; }
for f in README.md readme.md README.rst README; do if [ -f "$f" ]; then show "$f" 6000; break; fi; done
for f in package.json pyproject.toml requirements.txt Cargo.toml go.mod; do if [ -f "$f" ]; then show "$f" 2500; fi; done
main=$(sed -n 's/^ *"main": *"\\([^"]*\\)".*/\\1/p' package.json 2>/dev/null | head -1)
for f in $main index.js index.ts src/index.ts src/index.js lib/index.js main.py app.py src/main.py main.go src/main.rs; do if [ -f "$f" ]; then show "$f" 9000; break; fi; done`;

export const run = internalAction({
  args: { roastId: v.id("roasts") },
  handler: (ctx, { roastId }) => inOwnTrace(async () => {
    const Sentry = initSentry();
    const say = (step: string, status?: "running" | "reviewing" | "done" | "failed", error?: string) =>
      ctx.runMutation(internal.roasts.progress, { id: roastId, step, status, error });

    const roast = await ctx.runQuery(internal.roasts.getInternal, { id: roastId });
    if (!roast) return;

    let box: RoastSandbox | undefined;
    await Sentry.startSpan(
      { op: "function", name: "roast pipeline", forceTransaction: true, attributes: { "roast.repo": roast.repoUrl } },
      async () => {
        try {
          await say("Spinning up a Daytona sandbox", "running");
          box = await RoastSandbox.create(roastId);

          await say("Cloning the repo");
          const clone = await box.sh(`mkdir -p /tmp/roast && git clone --depth 1 '${roast.repoUrl}.git' ${WORKDIR}`, {
            cwd: "/",
            env: { GIT_TERMINAL_PROMPT: "0" }, // fail fast instead of asking for a password
            timeout: 120,
          });
          if (clone.code !== 0) {
            const missing = /could not read Username|terminal prompts disabled|not found|Authentication failed/i.test(clone.out);
            throw new Error(missing ? "That repo doesn't exist or isn't public. Check the owner and name." : `Clone failed: ${clone.out.slice(-300)}`);
          }

          await say("Running the repo's own checks");
          const started = Date.now();
          const prepared = await box.sh(PREPARE, { timeout: 300 });
          if (prepared.out.includes("added node")) await say("Added Node to the sandbox");
          const kind = testKind(prepared.out);
          if (kind) await say("Running the repo's tests before touching anything");
          const { tests, out: testOut } = await baseline(box, kind);
          const checks = `${prepared.out.replace(/^@@tests.*$/m, "").trim()}\n== tests before any change: ${tests.command ?? "none"}${tests.before ? `, exit ${tests.before.exit}` : ""}\n${testOut.slice(-2500)}`;

          await say("The agent is reading your code");
          const lang = roast.lang ?? "en";
          const context = (await box.sh(CONTEXT, { timeout: 60, max: 30000 })).out;
          const sandbox = box;
          const refused: string[] = [];
          let fixed: Extract<Tried, { ok: true }> | undefined;
          const raw = await roastRepo(box, roast.repoUrl, checks, context, lang, (msg) => say(msg), async (fix) => {
            await say(tests.before && !tests.note ? `Trying the fix and running ${tests.command} again` : "Trying the fix");
            // Convex stops an action at 10 minutes, so a slow run skips the second test run.
            const time = Date.now() - started < 6 * 60_000;
            const got = await tryFix(sandbox, fix, { kind: tests.note || !time ? null : kind, run: tests.before });
            if (got.ok) {
              fixed = got;
              return null;
            }
            refused.push(got.why.slice(0, 200));
            const again = refused.length < 2 && Date.now() - started < 5 * 60_000;
            await say(again ? `Refused the fix: ${got.why}. Asking for a better one` : `Refused the fix: ${got.why}`);
            return { why: got.detail ? `${got.why}:\n${got.detail}` : got.why, again };
          });
          const { usage, model } = raw;
          const result = scrubPeople(raw.result, roast.repoUrl, context);
          // A refused fix must not turn up in the report as if it had shipped.
          const shipped = fixed ? result.fix : null;
          if (shipped) shipped.path = shipped.path.trim().replace(/^\.\//, "");
          if (fixed?.tests) tests.after = fixed.tests;
          // Tests that still pass show no harm was done. A check that fails on the old code shows the fix was needed.
          let check = fixed?.check;
          if (fixed && shipped && !check && canProve(fixed.change)) {
            await say("Asking the agent to prove the fix");
            try {
              let last: { code: string; why: string } | undefined;
              for (let i = 0; i < 2 && !check && Date.now() - started < 6 * 60_000; i++) {
                const wrote = await writeCheck(fixed.change, shipped.explanation, last);
                usage.input += wrote.usage.input;
                usage.output += wrote.usage.output;
                const got = await redToGreen(box, fixed.change, wrote.code);
                check = got.check;
                // Written with both versions in view, so it describes the fix that shipped and not the one it first had in mind.
                if (tidyExplanation(wrote.summary)) shipped.explanation = tidyExplanation(wrote.summary);
                if (got.why) last = { code: wrote.code, why: got.why };
              }
            } catch (e) {
              Sentry.captureException(e); // the fix stands without it
            }
            await box.write(fixed.change.path, fixed.change.next);
          }
          if (check) await say("The check fails on the old code and passes on the fixed code");
          else if (fixed && canProve(fixed.change)) await say("No check could prove this fix, so the page won't claim one");
          await ctx.runMutation(internal.roasts.saveRoast, {
            id: roastId,
            verdict: String(result.verdict).slice(0, 80),
            score: Math.max(0, Math.min(100, Math.round(Number(result.score) || 0))),
            roastText: String(result.roast_english).slice(0, 2000),
            roastHindi: result.roast_hindi ? String(result.roast_hindi).slice(0, 1200) : undefined,
            issues: (result.issues ?? []).slice(0, 8).map((i) => ({
              title: String(i.title).slice(0, 200),
              severity: String(i.severity ?? "low"),
              file: i.file ? String(i.file).slice(0, 200) : undefined,
            })),
            fixPath: shipped?.path,
            fixExplanation: shipped ? tidyExplanation(shipped.explanation) : undefined,
            fixDiff: fixed?.diff,
            tests,
            check,
            refused: refused.length ? refused : undefined,
            tokens: usage,
            model,
          });

          // The report and the voice get their own action, so a slow model can't push the
          // whole roast past Convex's 10 minute action limit. They run while the fix ships.
          await ctx.scheduler.runAfter(0, internal.pipeline.finish, {
            roastId,
            lang,
            roast: { ...result, fix: shipped ? { path: shipped.path, explanation: tidyExplanation(shipped.explanation) } : null },
            checks: `${checks}${tests.after ? `\n== tests after the fix: exit ${tests.after.exit}` : ""}`.slice(-3000),
          });

          if (!shipped || !entireConfigured()) {
            await say(shipped ? "Roast ready. Entire isn't configured, so no Trail" : "Roast ready. No safe fix this time", "done");
            return;
          }

          await say("Shipping the fix to Entire as a Trail");
          try {
          const token = await entireToken();
          const repo = await entireRepo(token);
          const base = `roast/${roastId}/base`;
          const branch = `roast/${roastId}/fix`;
          const fixPath = shipped.path.replace(/'/g, "");
          const push = await box.sh(
            [
              "set -e",
              "git config --global user.name 'Roast and Fix'",
              "git config --global user.email 'bot@roast-and-fix.dev'",
              `mkdir -p /tmp/fix && cp '${fixPath}' /tmp/fix/file`,
              `if git ls-files --error-unmatch '${fixPath}' >/dev/null 2>&1; then git checkout -- '${fixPath}'; else rm -f '${fixPath}'; fi`,
              "git ls-files -z > /tmp/fix/tracked",
              "rm -rf .git && git init -q -b main",
              "git add --pathspec-from-file=/tmp/fix/tracked --pathspec-file-nul",
              "git commit -q -m 'Snapshot of the roasted repo'",
              `git push -q '${repo.cloneUrl}' HEAD:refs/heads/${base}`,
              "git checkout -q -b fix",
              `mkdir -p "$(dirname '${fixPath}')" && cp /tmp/fix/file '${fixPath}'`,
              `git add -f -- '${fixPath}'`,
              "git commit -q -m 'Roast and Fix: one small fix'",
              `git push -q '${repo.cloneUrl}' HEAD:refs/heads/${branch}`,
            ].join("\n"),
            { env: gitAuthEnv(repo, token), timeout: 180 },
          );
          if (push.code !== 0) throw new Error(`Push to Entire failed: ${push.out.slice(-400)}`);

          const change = await createChange(repo, token, {
            title: `Roast and Fix: ${result.verdict}`.slice(0, 120),
            base,
            branch,
          });
          await ctx.runMutation(internal.roasts.saveTrail, {
            id: roastId,
            trailNumber: change.number,
            trailUrl: change.url,
          });
          await say("Entire's review agents are scoring the fix", "reviewing");
          if (change.number) {
            await ctx.scheduler.runAfter(30_000, internal.pipeline.pollTrail, { roastId, attempt: 0 });
          } else {
            await say("Trail opened on Entire", "done");
          }
          } catch (e) {
            // The roast is already served; an Entire hiccup shouldn't hide it from the feed.
            Sentry.captureException(e);
            console.error("entire step failed", (e as Error).message.slice(0, 500));
            await say("Roast ready. The fix couldn't reach Entire this time", "done");
          }
        } catch (e) {
          Sentry.captureException(e);
          await say("Something broke", "failed", (e as Error).message.slice(0, 500));
        } finally {
          await box?.dispose();
        }
      },
    );
    await Sentry.flush(5000);
  }),
});

export const finish = internalAction({
  args: { roastId: v.id("roasts"), lang: v.union(v.literal("en"), v.literal("hi")), roast: v.any(), checks: v.string() },
  handler: (ctx, { roastId, lang, roast: result, checks }) => inOwnTrace(async () => {
    const Sentry = initSentry();
    const roast = await ctx.runQuery(internal.roasts.getInternal, { id: roastId });
    if (!roast) return;
    const say = (step: string) => ctx.runMutation(internal.roasts.progress, { id: roastId, step });
    await Sentry.startSpan({ op: "function", name: "roast report and voice", forceTransaction: true }, async () => {
      try {
        await say("Designing your report");
        await streamReport({ repoUrl: roast.repoUrl, lang, roast: result, checks }, (text) =>
          ctx.runMutation(internal.roasts.saveReport, { id: roastId, report: text, reportDone: false }),
        ).then(({ text }) => ctx.runMutation(internal.roasts.saveReport, { id: roastId, report: text, reportDone: true }));
      } catch (e) {
        Sentry.captureException(e);
        await ctx.runMutation(internal.roasts.saveReport, { id: roastId, report: "", reportDone: true });
        await say("Report design failed, the plain roast still stands");
      }
      try {
        await say(lang === "hi" ? "Recording the roast in Hindi" : "Recording the roast");
        const spoken = lang === "hi" && result.roast_hindi ? result.roast_hindi : result.roast_english;
        const wav = await speak(String(spoken).slice(0, 1200), lang);
        const audioId = await ctx.storage.store(new Blob([wav], { type: "audio/wav" }));
        await ctx.runMutation(internal.roasts.saveAudio, { id: roastId, audioId });
      } catch (e) {
        Sentry.captureException(e);
        await say("Voice failed, the text roast still stands");
      }
    });
    await Sentry.flush(5000);
  }),
});

export const pollTrail = internalAction({
  args: { roastId: v.id("roasts"), attempt: v.number() },
  handler: (ctx, { roastId, attempt }) => inOwnTrace(async () => {
    const Sentry = initSentry();
    const roast = await ctx.runQuery(internal.roasts.getInternal, { id: roastId as Id<"roasts"> });
    if (!roast?.trailNumber) return;
    try {
      const token = await entireToken();
      const repo = await entireRepo(token);
      const { mergeable, gates } = await mergeability(repo, token, roast.trailNumber);
      await ctx.runMutation(internal.roasts.saveTrail, { id: roastId, mergeable, gates });
      const settled = gates.length > 0 && gates.every((g) => !["pending", "running", "queued"].includes(g.status));
      if (mergeable || settled || attempt >= 20) {
        await ctx.runMutation(internal.roasts.progress, {
          id: roastId,
          step: mergeable ? "Review agents passed it. Auto-merge is on" : "Review agents have spoken",
          status: "done",
        });
      } else {
        await ctx.scheduler.runAfter(30_000, internal.pipeline.pollTrail, { roastId, attempt: attempt + 1 });
      }
    } catch (e) {
      Sentry.captureException(e);
      if (attempt < 20) await ctx.scheduler.runAfter(60_000, internal.pipeline.pollTrail, { roastId, attempt: attempt + 1 });
    }
    await Sentry.flush(3000);
  }),
});
