# Roast and Fix

Paste a public GitHub repo. An agent clones it into a fresh Daytona sandbox, runs its checks, roasts it (English by default, Hindi on a toggle), makes one small safe fix, designs a report that streams in as live OpenUI and ships the fix to Entire as a Change that Entire's review agents score before auto-merge. Everything streams live through Convex.

- **Live app:** https://roast-and-fix-tau.vercel.app
- **Measured, old way against new way:** https://roast-and-fix-tau.vercel.app/#/numbers
- **Watch a bug go from trace to test, 90 seconds:** https://roast-and-fix-tau.vercel.app/walkthrough.mp4
- **Check it without any keys:** `npm install && npm test && npm run bench`

## Where each part of the stack does its work

| Technology | What breaks without it | Start reading at |
| --- | --- | --- |
| Convex | No live page, no pipeline, no experiment. Schema, queries, mutations, Node actions, scheduler, crons and custom JWT auth | `convex/schema.ts`, `convex/pipeline.ts`, `convex/crons.ts`, `convex/numbers.ts` |
| Daytona | Nowhere safe to run a stranger's code. One sandbox per roast runs the repo's tests before and after the fix | `server/sandbox.ts`, `server/proof.ts` |
| Entire | The fix has nowhere to go. It becomes a Change on an Entire-native repo, scored by two review agents and auto-merged | `server/entire.ts` |
| WorkOS | Nobody can start a roast. AuthKit signs people in and Convex verifies the token | `src/main.tsx`, `convex/auth.config.ts` |
| OpenUI | The report is plain text. The model writes a small UI program and the page renders it while it streams | `src/openui/library.tsx`, `server/report.ts` |
| Sentry | The bugs below stay hidden. Every model turn, tool call and sandbox step is a span | `server/sentry.ts`, `server/agent.ts`, `server/report.ts` |

## How it works

1. **Sign in** with WorkOS AuthKit. Convex verifies the WorkOS JWT (`convex/auth.config.ts`).
2. **Start a roast** (`convex/roasts.ts`). The mutation checks the URL, limits each user to 2 running roasts and schedules the pipeline.
3. **Daytona sandbox** (`server/sandbox.ts`, Daytona SDK v2). Shallow clone, language census, install, pyflakes, TODO count and one run of the repo's own tests (npm, pytest or go). The sandbox is deleted when the run ends.
4. **Agent** (`server/agent.ts`). A model (Gemini by default, or Groq) with four tools (`list_files`, `read_files`, `grep`, `submit_roast`) reads the code, all the files it wants in one call, writes the roast and returns one single-file fix.
5. **Proof** (`server/proof.ts`). The fix is applied in the sandbox and the tests run again. A fix that breaks them, changes nothing useful or rewrites a link is undone and refused, and the agent gets one more try with the reason. For a code fix the agent is asked for a small check, shown only when it fails on the old code and passes on the new.
6. **Report** (`server/report.ts`, `src/openui/library.tsx`). A second model call writes the report in OpenUI Lang using a small Roast and Fix component library (Verdict, Roast, StatRow, IssueList, Fix, Callout, Tags). It streams into Convex and the browser renders it with OpenUI's `Renderer` while it is still being written, so each repo gets the screen that fits it. If a model says nothing for 6 seconds a second one is asked as well and the first to speak wins (`server/stream.ts`). A report that breaks off halfway is written again while what the visitor already has stays on screen. The run page around it wipes the old code into the fixed code (`src/Burn.tsx`). The system prompt is generated from the library by `scripts/gen-openui-prompt.tsx`.
7. **Entire** (`server/entire.ts`). The sandbox pushes a snapshot branch and a fix branch to an Entire-native repo, opens a Change with auto-merge on, and Convex polls its mergeability while Entire's free Code review and Slop review agents run.
8. **Sentry Agent Tracing**. Every run is one `gen_ai.invoke_agent` span with `gen_ai.chat` spans (model, input and output tokens) and `gen_ai.execute_tool` spans, plus spans for Daytona and Entire calls. The report span records when the response headers, the first chunk and the first readable word arrived, each on its own, and `gen_ai.response.time_to_first_token` is the word. The agent span counts model turns, file reads and repeat reads. The run page links each roast to its trace id.

## Measure it

**`npm run bench`** needs no keys. It plays the same 30 made-up schedules (healthy models, models that never answer, models that open a stream and then go quiet) to the two older read loops and to the one that ships. The version before this one lost the start of the report in 6 of the 30. This one loses none. The numbers are in [docs/bench-loops.md](docs/bench-loops.md) and the loops are in [scripts/bench.ts](scripts/bench.ts).

**The live experiment** is `server/probe.ts` and `convex/probe.ts`. The same report and the same small repo went to the real models the old way and the new way, one right after the other, taking turns at going first. In the 10 rounds where Flash could be asked, the median wait for the first word went from 31 seconds to 6.4 and the slowest from 154 to 8.2. In round 3 the new code served half a report. Sentry showed why, it's fixed and it still counts as a failure here. All rounds, the ones left out and the reason are in [docs/experiment.md](docs/experiment.md). Every point on the [numbers page](https://roast-and-fix-tau.vercel.app/#/numbers) carries the id of its Sentry trace.

## Run it yourself

```bash
npm install
npx convex dev            # creates a dev deployment and writes VITE_CONVEX_URL to .env.local
npm run dev
```

To switch the live agent, report and proof generation to Groq, configure the server-side Convex environment with `LLM_PROVIDER=groq`, `GROQ_API_KEY`, and optionally `GROQ_MODEL` (defaults to GPT-OSS 120B with 20B fallback). Verify the account/model quota before enabling; never put the API key in the browser. Existing saved reports retain their historical model evidence.

Convex environment variables: `DAYTONA_API_KEY`, `GEMINI_API_KEY` (optional `GEMINI_MODEL`), `WORKOS_CLIENT_ID`, `SENTRY_DSN`, `ENTIRE_SA_SECRET`, `ENTIRE_SA_ID`, `ENTIRE_PROJECT`, `ENTIRE_REPO`.

Frontend variables: `VITE_WORKOS_CLIENT_ID`, `VITE_SENTRY_DSN` (optional `VITE_WORKOS_REDIRECT_URI`).

The production build on Vercel runs `npx convex deploy --cmd 'npm run build'` with `CONVEX_DEPLOY_KEY`.

## The run receipt

A run receipt separates recorded artifacts from completion claims: a diff is not an Entire Change, and a mergeable Change is not necessarily merged. The report action may still be running after the main action ends. Each stage shows its available evidence, and users can download the JSON receipt without rerunning the agent. The retained log span is not an end-to-end duration. The home page offers a no-sign-in shortcut directly to an existing completed, scored run, preferring one with an Entire mergeability result.

`npm test` runs 60 tests with no keys: streams that stall, break off or split a letter in two (`tests/stream.test.ts`), the agent loop against a scripted model, the red-to-green proof against real `git apply`, the rules that refuse an empty fix and the receipt.

See [BUILD_LOG.md](BUILD_LOG.md) for how it was built.
