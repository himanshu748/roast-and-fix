# Build log

Built for Convex Build Break, Week 1 (Dec 14 to Dec 20, 2026), and DEV's Sentry Agent Tracing Challenge.

## Dec 15: picking the idea

- Read every partner's December launches first, so the app leans on what just shipped: Entire's free review agents and auto-merge (Dec 14), AssemblyAI TTS-1.1 with Hindi voices (Dec 9), Daytona's v2 SDK, Sentry Agent Tracing, WorkOS AuthKit.
- Merged two ideas into one: a repo roast (fun to share) and a fix loop (useful). Roast and Fix does both in one run.
- Kept it on free tiers: Gemini's free tier for the agent, Entire's preset review agents instead of a paid custom one, Convex and Vercel free plans.

## Dec 16: wiring the stack

- Convex project `roast-and-fix`, WorkOS app, Sentry project, Entire org, project and native repo `roast-sandbox` with a service account, Vercel project. Secrets live only in the Convex and Vercel dashboards.
- Schema: one `roasts` table with status, a rolling step log, the roast in two languages, the fix diff, the audio file id, the Entire Change number and its review gates, and token usage.
- Pipeline as one Convex Node action: sandbox, clone, checks, agent, voice, push to Entire, open a Change, then a scheduled poller for the review gates.
- Decisions:
  - WorkOS for auth through `@convex-dev/workos`, so Convex trusts the AuthKit JWT directly.
  - The agent gets read-only tools plus one `submit_roast` call. It can change one file at most, so a fix is easy to review.
  - The Entire push snapshots only tracked files (no `node_modules`), on an orphan branch per roast, then a fix branch on top. The bearer token goes through `GIT_CONFIG_*` env vars so it never lands in argv or `.git/config`.
  - The app finds its Entire repo through Core's repository directory and routes calls to the repo's processing region, instead of hardcoding ids.
  - Sentry spans follow the gen_ai conventions, so runs show up in Sentry's AI Agents view with model calls, tool calls and token counts.
