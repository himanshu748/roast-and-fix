# Hackathon log

- **Project:** Roast and Fix
- **Event:** Build Break
- **What it does:** Paste a public GitHub repo and an agent runs it in a sandbox, roasts it and ships one small fix to Entire, where review agents score it before it auto-merges.
- **Live app:** https://roast-and-fix-tau.vercel.app
- **Repo:** https://github.com/himanshu748/roast-and-fix
- **Frontend:** Vercel
- **Convex deployment:** https://expert-lark-543.convex.cloud
- **Components:** none
- **Partner stack:** convex, workos, daytona, entire, sentry
- **Convex features:** schema, indexes, queries, mutations, actions, Node actions, scheduler, crons, custom JWT auth
- **Auth:** WorkOS
- **AI models:** gemini-flash-lite-latest, gemini-flash-latest (fallback)
- **Started:** 2026-12-16T09:07:31Z
- **Last updated:** 2026-12-27T15:25:00Z

## Partner evidence

- **Convex:** realtime roasts table, pipeline action, scheduled Entire poller, stale-run cron and the live old against new experiment with its public numbers page (`convex/schema.ts`, `convex/roasts.ts`, `convex/pipeline.ts`, `convex/crons.ts`, `convex/probe.ts`, `convex/numbers.ts`)
- **WorkOS:** AuthKit sign-in, verified by Convex as a JWT (`convex/auth.config.ts`, `src/main.tsx`, `package.json`)
- **Daytona:** one throwaway sandbox per roast that clones the repo, runs its tests before and after the fix and refuses a fix that breaks them (`server/sandbox.ts`, `server/proof.ts`, `package.json`)
- **Entire:** pushes the repo and the fix to a native repo, opens a Change, reads the review gates (`server/entire.ts`, `convex/pipeline.ts`)
- **Sentry:** agent tracing with gen_ai spans plus error capture, server and client. The report span records headers, first chunk and first word apart, and whether the report was finished. A trace of the live experiment found a bug the numbers had hidden (`server/sentry.ts`, `server/report.ts`, `server/agent.ts`, `convex/probe.ts`, `src/main.tsx`, `package.json`)

## Log

### 2026-12-16 - d8d1070
First build of the whole loop: Daytona sandbox, Gemini agent with read-only tools and one submit call, AssemblyAI voice, push to Entire and a Change, live Convex UI with WorkOS sign-in (`convex/pipeline.ts`, `server/*.ts`, `src/App.tsx`).

### 2026-12-17 - 933594b
Redesigned the landing and roast pages. The report is now OpenUI generated UI that streams in from Convex. English is the default with a Hindi toggle (`src/App.tsx`, `src/RoastView.tsx`, `src/openui/`, `server/report.ts`).

### 2026-12-18 - c1f8c93 to d0e931d
Made it survive real repos: any GitHub URL form, cloning into /tmp on Daytona v2, Gemini model fallback inside the free tier, live agent steps, timeouts on stuck calls, roasts kept on the code (`server/gemini.ts`, `server/agent.ts`, `server/sandbox.ts`).

### 2026-12-19 - c54bed6
Backend hardening: per-user limits, 24 hour reuse of a repo's roast, a cron that reaps stale runs, safer fix checks (`convex/roasts.ts`, `convex/crons.ts`, `convex/pipeline.ts`).

### 2026-12-19 - 84ebf6b, fc72d94
HTTP fallback through Convex's HTTP client when the websocket doesn't connect, for both reading roasts and starting one (`src/live.ts`, `src/App.tsx`).

### 2026-12-19 - da84338 to 1fda0b8
Got the Entire step working. Turned on auto-merge and the Findings gate on the repo, stopped sending auto_merge from the service account, and opened the Change through a repo-scoped Trail plus a linked branch when the one-step route answers 500. Fixes that change a link are skipped, and roasts never mention the author (`server/entire.ts`, `server/agent.ts`, `convex/pipeline.ts`).

### 2026-12-19 - 3e87a98
Verified end to end on jonschlinkert/is-glob: roast 72/100, voice, a .gitignore fix, Entire Change #1 with the findings gate passed and auto-merge on. Build log for Dec 18 and 19 (`BUILD_LOG.md`).

### 2026-12-20 - 04cde8e to f48001d
Redesign: full-bleed hero with a canvas ember field that leans toward the pointer, a ticker of real verdicts from the live feed, a sticky "watch one cook" section with the streaming OpenUI demo, count-up stats, chapter list, a custom voice player and a big wordmark footer. Respects reduced motion. Fixes that only change whitespace are skipped now (`src/App.tsx`, `src/motion.tsx`, `src/RoastView.tsx`, `src/styles.css`, `convex/pipeline.ts`).


### 2026-12-21 - 0897285

The report header timeout now starts before the response headers arrive. The following real is-odd run switched model after 20 seconds and completed the report/voice step in 24.82 seconds. See the recorded results and qualifications in [BUILD_LOG.md](BUILD_LOG.md).

### 2026-12-22 - 93941da

Browser fallback fix: when a browser blocks WebSockets, keep the page available by using HTTP rather than letting the page crash.

### 2026-12-24 - 30c68c3

The report page derives stage status from recorded artifacts instead of treating the main action's terminal status as evidence of every parallel step succeeding. It distinguishes a recorded diff, an Entire Change, reported mergeability, and actual merge confirmation. A downloadable JSON receipt contains only structured evidence already needed by the public report; no raw log messages, gate rationale, user identity or audio URL. Retained log timestamps are labeled as a span, not as the total runtime. No new paid service or inference calls are needed to read or download a receipt. The home page can also open an existing completed, scored public run without requiring sign-in or creating a run.

The local test suite checks incomplete reports, failed voice, missing Entire submission, unknown/false/true mergeability, retained timing, export fields and the React receipt panel. This is live: on Dec 25 the recorded run, its voice, its report and the receipt download were all opened on the production site without signing in.

### 2026-12-25 - 5a4f46b

Read the four fixes Entire had passed so far. All four were tiny and three changed nothing useful: a space inside a comment, a trailing newline and an ignore rule the file already had. The app now refuses those, keeps a refused fix out of the report and ships fixes that add a new file, which used to be dropped as "changed nothing" (`server/fixChecks.ts`, `convex/pipeline.ts`, `server/report.ts`, `server/agent.ts`). The three useless ones are now tests (`tests/fixChecks.test.ts`). Copy link confirms it worked, the Entire link says it needs a login and the home page says Week 2 (`src/RoastView.tsx`, `src/App.tsx`). Checked with 18 local tests, a typecheck and a build.

### 2026-12-25 - b4e2378

Prove the fix. The sandbox runs the repo's own tests before the agent's fix and again after it, and undoes a fix that makes them worse. A refused fix goes back to the agent once with the reason. For code fixes the agent can also write a small check, which counts only when it fails on the old code and passes on the fixed code. The run page and the receipt show the results, including refused fixes, and the fix downloads as a patch for `git apply` (`server/proof.ts`, `server/agent.ts`, `convex/pipeline.ts`, `src/ProofPanel.tsx`, `src/RoastView.tsx`). The home page now features the run with the strongest evidence (`src/runEvidence.ts`).

Checked with 34 local tests, which include real `git apply` and a scripted model for the second try, and by running the sandbox commands on five public repos with Node missing. The first live roast on it, jonschlinkert/sort-asc, found a real crash (sorting numbers), fixed it with the repo's test passing before and after, and passed Entire's review.

### 2026-12-26 - 717179c

What the sort-asc roast showed: the agent fixed the bug but left out the check that proves it. The app now asks for that check on its own, tells the agent why when one is turned down and gives it a second go. A check that only reads the file's text doesn't count (`server/agent.ts`, `server/proof.ts`, `convex/pipeline.ts`). A repo roasted by an older pipeline can be roasted again the same day (`convex/roasts.ts`). The home page totals no longer read 0 until you scroll to them (`src/motion.tsx`, `src/App.tsx`). 37 local tests pass. The new check has not run in a live roast yet.

### 2026-12-26 - 15c17d2

New design for the first screen and the run page. The first screen carries a real finished run: play its roast, and watch a line of fire turn the old code into the fixed code, or drag it (`src/Burn.tsx`, `src/diff.ts`). On a run page the roast lights up word by word as the voice says it, timed from the sound itself, and pressing a word plays from there (`src/Voice.tsx`, `src/caption.ts`). A card's score, name and verdict grow into the run's page and shrink back, and going back lands where you left (`src/morph.ts`). A roast in progress shows what the agent is doing and for how long. The repo box says what's wrong before you sign in and points to an earlier run of the same repo. Sections used to stay hidden until you scrolled to them; now they are always there. All motion respects the reduced motion setting. Checked with 42 local tests and in a browser from 360 to 1920 px wide.

### 2026-12-27 - 0c2f1ee

First live run of the check that proves a fix. The second roast of jonschlinkert/sort-asc wrote a script that failed on the old code and passed on the fixed code, and the repo's own test passed before and after. That run also showed the agent changing its mind inside the fix's description, so the description now drops anything said before a change of mind and is rewritten with both versions of the file in view (`server/explain.ts`, `server/agent.ts`, `convex/pipeline.ts`, `src/RoastView.tsx`). Checked with 44 local tests, a typecheck and a build.

### 2026-12-27 - b3ca629

Two more things that run showed. Signing out ended on a WorkOS error page; it now returns to the home page (`src/App.tsx`). In the before and after view a replaced line shares its place with the new one, and a last line whose newline changed is no longer marked as changed (`src/diff.ts`, `src/Burn.tsx`). Checked with 45 local tests, a typecheck, a build and a browser at phone and laptop size.

### 2026-12-27 - 8749f07

Took out the spoken roast. The player, the Save voice button, the Voice step and the AssemblyAI call are gone (`src/RoastView.tsx`, `src/App.tsx`, `convex/pipeline.ts`), so AssemblyAI is off the partner stack above. The written roast stays and older runs still open. The run now has four steps: sandbox, roast, report, fix.

### 2026-12-27 - 9cbfcf2 to 70264b3

The report no longer waits on a silent model: after 6 seconds a second one is asked as well and the first to speak wins (`server/stream.ts`, `server/report.ts`). That replaced a loop that could lose the start of a report, which `npm run bench` reproduces without any keys (`scripts/bench.ts`, `docs/bench-loops.md`). The first word a visitor can read is measured apart from response headers and empty chunks. The old and the new way run side by side on the live app, every call with its own Sentry trace, on a public page (`convex/probe.ts`, `convex/numbers.ts`, `src/NumbersPage.tsx`). In round 3 a trace showed the new code serving half a report, so a model that breaks off can be asked again and an unfinished report counts as a failure. The agent reads files together and is only offered files it hasn't seen (`server/agent.ts`). Checked with 63 local tests, a typecheck, a build and a browser at phone and laptop size.

In the 10 rounds where Flash could be asked, half the reports began within 31 seconds the old way and 6.4 the new way, and the slowest took 154 against 8.2. The new way failed once in 10, the half report of round 3, and the old way was faster twice. Then the experiment had used up Flash's free quota for the day, so 14 more rounds only compared Flash-Lite with itself. They came out even and are counted apart. Every round is in `docs/experiment.md`. On the agent side, 19 rounds each: 4.0 model turns down to 2.3, a median of 5,834 tokens down to 3,177 and 12 repeat reads down to 0. Three runs failed on each side.
