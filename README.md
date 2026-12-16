# Roast and Fix

Paste a public GitHub repo. An agent clones it into a fresh Daytona sandbox, runs its checks, roasts it like an Indian stand-up comic (in English and in Hindi), makes one small safe fix, reads the roast aloud in Hindi, and ships the fix to Entire as a Change that Entire's review agents score before auto-merge. Everything streams live through Convex.

Live: https://roast-and-fix-tau.vercel.app

## How it works

1. **Sign in** with WorkOS AuthKit. Convex verifies the WorkOS JWT (`convex/auth.config.ts`).
2. **Start a roast** (`convex/roasts.ts`). The mutation checks the URL, limits each user to 2 running roasts and schedules the pipeline.
3. **Daytona sandbox** (`server/sandbox.ts`, Daytona SDK v2). Shallow clone, language census, `npm install --ignore-scripts` + `npm test`, pyflakes, TODO count. The sandbox is deleted when the run ends.
4. **Agent** (`server/agent.ts`). A Gemini model with four tools (`list_files`, `read_file`, `grep`, `submit_roast`) reads the code, writes the roast and returns one single-file fix.
5. **Voice** (`server/tts.ts`). AssemblyAI TTS-1.1 reads the Hindi roast with the `aai-shubham` voice. The WAV goes into Convex file storage.
6. **Entire** (`server/entire.ts`). The sandbox pushes a snapshot branch and a fix branch to an Entire-native repo, opens a Change with auto-merge on, and Convex polls its mergeability while Entire's free Code review and Slop review agents run.
7. **Sentry Agent Tracing**. Every run is one `gen_ai.invoke_agent` span with `gen_ai.chat` spans (model, input and output tokens) and `gen_ai.execute_tool` spans, plus spans for Daytona, TTS and Entire calls.

## Stack

| Partner | Used for |
| --- | --- |
| Convex | Database, realtime UI, scheduler, file storage, Node actions |
| Daytona | Throwaway sandbox per roast (SDK v2) |
| AssemblyAI | TTS-1.1 Hindi voice |
| Entire | Native repo, Changes, free review agents, auto-merge |
| WorkOS | AuthKit sign-in |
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

See [BUILD_LOG.md](BUILD_LOG.md) for how it was built.
