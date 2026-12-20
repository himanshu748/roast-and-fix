# Hackathon log

- **Project:** Roast and Fix
- **Event:** Build Break
- **What it does:** Paste a public GitHub repo and an agent runs it in a sandbox, roasts it out loud and ships one small fix to Entire, where review agents score it before it auto-merges.
- **Live app:** https://roast-and-fix-tau.vercel.app
- **Repo:** https://github.com/himanshu748/roast-and-fix
- **Frontend:** Vercel
- **Convex deployment:** https://expert-lark-543.convex.cloud
- **Components:** none
- **Partner stack:** convex, workos, daytona, assemblyai, entire, sentry
- **Convex features:** schema, indexes, queries, mutations, actions, Node actions, scheduler, crons, file storage, custom JWT auth
- **Auth:** WorkOS
- **AI models:** gemini-flash-lite-latest, gemini-flash-latest (fallback), assemblyai-tts-1-1
- **Started:** 2026-12-16T09:07:31Z
- **Last updated:** 2026-12-20T02:55:00Z

## Partner evidence

- **Convex:** realtime roasts table, pipeline action, scheduled Entire poller, stale-run cron, audio in file storage (`convex/schema.ts`, `convex/roasts.ts`, `convex/pipeline.ts`, `convex/crons.ts`)
- **WorkOS:** AuthKit sign-in, verified by Convex as a JWT (`convex/auth.config.ts`, `src/main.tsx`, `package.json`)
- **Daytona:** one throwaway sandbox per roast that clones the repo, runs its checks and applies the fix (`server/sandbox.ts`, `package.json`)
- **AssemblyAI:** TTS-1.1 reads the roast aloud in English or Hindi (`server/tts.ts`)
- **Entire:** pushes the repo and the fix to a native repo, opens a Change, reads the review gates (`server/entire.ts`, `convex/pipeline.ts`)
- **Sentry:** agent tracing with gen_ai spans plus error capture, server and client (`server/sentry.ts`, `src/main.tsx`, `package.json`)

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
