# Roast and Fix

Paste a public GitHub repo. An agent clones it into a fresh Daytona sandbox, runs its checks, roasts it, makes one small safe fix, designs a report that streams in as live OpenUI, reads the roast out loud (English by default, Hindi on a toggle) and ships the fix to Entire as a Change that Entire's review agents score before auto-merge. Everything streams live through Convex.

Live: https://roast-and-fix-tau.vercel.app

## How it works

1. **Sign in** with WorkOS AuthKit. Convex verifies the WorkOS JWT (`convex/auth.config.ts`).
2. **Start a roast** (`convex/roasts.ts`). The mutation checks the URL, limits each user to 2 running roasts and schedules the pipeline.
3. **Daytona sandbox** (`server/sandbox.ts`, Daytona SDK v2). Shallow clone, language census, install, pyflakes, TODO count and one run of the repo's own tests (npm, pytest or go). The sandbox is deleted when the run ends.
4. **Agent** (`server/agent.ts`). A Gemini model with four tools (`list_files`, `read_file`, `grep`, `submit_roast`) reads the code, writes the roast and returns one single-file fix.
5. **Proof** (`server/proof.ts`). The fix is applied in the sandbox and the tests run again. A fix that breaks them, changes nothing useful or rewrites a link is undone and refused, and the agent gets one more try with the reason. For a code fix the agent is asked for a small check, shown only when it fails on the old code and passes on the new.
6. **Report** (`server/report.ts`, `src/openui/library.tsx`). A second model call writes the report in OpenUI Lang using a small Roast and Fix component library (Verdict, Roast, StatRow, IssueList, Fix, Callout, Tags). It streams into Convex and the browser renders it with OpenUI's `Renderer` while it is still being written, so each repo gets the screen that fits it. The run page around it plays the roast with the words lighting up in time (`src/Voice.tsx`) and wipes the old code into the fixed code (`src/Burn.tsx`). The system prompt is generated from the library by `scripts/gen-openui-prompt.tsx`.
7. **Voice** (`server/tts.ts`). AssemblyAI TTS-1.1 reads the roast: `aai-montgomery` in English, `aai-shubham` in Hindi. The WAV goes into Convex file storage.
8. **Entire** (`server/entire.ts`). The sandbox pushes a snapshot branch and a fix branch to an Entire-native repo, opens a Change with auto-merge on, and Convex polls its mergeability while Entire's free Code review and Slop review agents run.
9. **Sentry Agent Tracing**. Every run is one `gen_ai.invoke_agent` span with `gen_ai.chat` spans (model, input and output tokens) and `gen_ai.execute_tool` spans, plus spans for Daytona, TTS and Entire calls.

## Stack

| Technology | Used for |
| --- | --- |
| Convex | Database, realtime UI, scheduler, file storage, Node actions |
| Daytona | Throwaway sandbox per roast (SDK v2) |
| AssemblyAI | TTS-1.1 voices in English and Hindi |
| Entire | Native repo, Changes, free review agents, auto-merge |
| WorkOS | AuthKit sign-in |
| OpenUI | The report is generated UI, rendered with `@openuidev/react-lang` |
| Sentry | Agent tracing and error monitoring, browser and server |

## Run it yourself

```bash
npm install
npx convex dev            # creates a dev deployment and writes VITE_CONVEX_URL to .env.local
npm run dev
```

Convex environment variables: `DAYTONA_API_KEY`, `GEMINI_API_KEY` (optional `GEMINI_MODEL`), `ASSEMBLYAI_API_KEY`, `WORKOS_CLIENT_ID`, `SENTRY_DSN`, `ENTIRE_SA_SECRET`, `ENTIRE_SA_ID`, `ENTIRE_PROJECT`, `ENTIRE_REPO`.

Frontend variables: `VITE_WORKOS_CLIENT_ID`, `VITE_SENTRY_DSN` (optional `VITE_WORKOS_REDIRECT_URI`).

The production build on Vercel runs `npx convex deploy --cmd 'npm run build'` with `CONVEX_DEPLOY_KEY`.

## Verify a run

A run receipt separates recorded artifacts from completion claims: a diff is not an Entire Change, and a mergeable Change is not necessarily merged. The report/voice action may still be running after the main action ends. Each stage shows its available evidence, and users can download the JSON receipt without rerunning the agent. The retained log span is not an end-to-end duration. The home page offers a no-sign-in shortcut directly to an existing completed, scored run, preferring one with an Entire mergeability result.

`npm test` checks the recorded stage and receipt semantics, including rendered receipt markup, plus the rules that refuse an empty fix (`server/fixChecks.ts`). No third-party keys are needed for these tests.

See [BUILD_LOG.md](BUILD_LOG.md) for how it was built.
