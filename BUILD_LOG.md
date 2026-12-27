# Build log

Built for Convex Build Break: started in Week 1 (Dec 14 to Dec 20, 2026), improved for Week 2 (Dec 21 to Dec 27), and DEV's Sentry Agent Tracing Challenge.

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

## Dec 17: design pass, English first, OpenUI report

- Rebuilt the UI as a proper landing page: hero with one input, a live counter strip, the live feed, how it works and the stack, then a shareable page per roast (`#/r/<id>`) with a pipeline tracker, audio player, diff view and the Entire review gates.
- English is now the default roast language. Hindi is a toggle, so the agent only writes Hindi when asked and the voice matches the choice.
- The roast report is now generated UI. The agent answers in OpenUI Lang with our own component library, the report streams into Convex in chunks and the page renders it while it is still being written. A messy repo gets a severity board, a tidy one gets a short verdict.
- The landing page demo is the same OpenUI renderer replaying a sample report, so what you see before signing in is the real thing.
- The public feed shows only a first name, never an email.

## Dec 18: making it survive real repos

- Sentry showed five errors on the first real runs. Fixed four the same day: production Convex hides thrown errors as "Server Error", so user-facing failures now use `ConvexError`; Gemini calls got a model fallback; the agent's file reads were capped; the poller stopped retrying forever.
- First full roast end to end: 16 seconds from paste to a streamed OpenUI report with voice.
- Switched the agent to `gemini-flash-lite-latest`, which stays inside the free tier without 429s.

## Dec 19: the Entire step, and keeping it kind

- Roasts must be about code, never people. One run joked about the package author, so the prompt now says so, and a `scrubPeople` pass drops any sentence that names the repo owner or the package author, uses he/she, or jokes about anyone's love life.
- The cloud browsers some judges use can't always hold a websocket. The feed and roast pages now fall back to Convex's HTTP client after 5 seconds, and starting a roast falls back to an HTTP mutation with the AuthKit token.
- Entire refused the Change three different ways before it worked:
  - `auto_merge_policy_disabled`: auto-merge was off on the repo. Turned it on in the repo's Gates settings and enabled the Findings gate (Code review and Slop agents, High and above blocks).
  - `auto_merge_needs_person`: a service account can't switch auto-merge on for a Change. The app now leaves the field out, and the repo policy starts every Change with auto-merge on.
  - `500 internal_error` on `POST /repos/{id}/changes`: that route opens a project Trail with the Change inside, which needs project management. The app now takes the documented two-step route for a repository writer: open a Trail scoped to the repo, then add the pushed branch to it with `branchAction: "link"`.
- Fixes that change a link are skipped now. One run "fixed" a CI badge by pointing it at a repo that doesn't exist.
- Fix explanations are cut to two sentences, so the agent's working notes never reach the page.
- Result: `jonschlinkert/is-glob` got a roast (72/100), a `.gitignore` fix and Change #1 on Entire, scored by the review agents.

## Dec 20: what Sentry Agent Tracing showed

- One "run" in Sentry's Agents view had 13 model calls and 72K tokens, which the 4 turn cap makes impossible. It was three roasts in one trace: Convex keeps the Node process warm and spans without a parent shared one trace id. Every action now runs in `Sentry.withIsolationScope` + `Sentry.startNewTrace`.
- The agent's AI spans showed `list_files` and `read_file README.md` on things already in its first message, each costing a full extra turn (input 3K → 3.1K → 8.1K). The tool layer now answers "already in your context" for those, and tags the span.
- The report stream sat silent for 2.14 minutes on one model before sending all 313 tokens. It now gets 20 seconds to send a first chunk, then moves to the next model, and records time to first token.
- The agent span now names the model that actually ran, and the report span carries its input.

## Dec 21: checking the fixes in Sentry

- After-fix roast (escape-string-regexp): one agent run per trace, duplicate read_file calls answered from context in under 0.3 ms, chat inputs flat at 1.7K to 2.1K tokens.
- The report step still took 2.52 min. The trace showed `fetch()` itself waiting 150s for Gemini's headers, so the 20s first-chunk timer never started. Fixed by timing the headers too (0897285).
- Next roast (is-odd): gemini-flash-latest cut at 20.00s, Flash-Lite answered in 1.10s, chat report 21.61s, whole report and voice step 24.82s (was 2.58 min).


## Dec 24: evidence users and judges can trust (Week 2)

- The existing page marked all pipeline stages as done when the main action finished, even though report and voice run in a separate Convex action. Stage indicators now use stored evidence; incomplete or failed artifacts do not become green simply because the main action stopped.
- The Entire panel distinguishes a diff from a recorded Change and a mergeability result. It no longer says an unsubmitted diff is “on its way” after a terminal run. A reported mergeable change is not claimed to be merged.
- The new receipt presents those distinctions in the report itself. A no-sign-in shortcut opens an existing scored, completed run and prefers one with reported Entire mergeability; it makes no new agent call. It exports a small, human-readable JSON evidence record without refreshing the run, calling another service, exporting raw log messages, linking audio, or including user identity. Retained timestamps describe only the recorded span.
- Local verification: 12 tests (ten state/receipt/selection checks and two React rendering checks). No production deployment, full new live-agent run or new Entire Change is claimed by this work.

## Dec 25: is the fix worth shipping?

- Opened every fix Entire had passed. One added a space inside a comment, one added a trailing newline, one ignored `.DS_Store` in a file that already ignored `*.DS_Store`. Only `.eslintcache` on is-glob added anything. Review agents pass a change that does no harm; they don't ask if it was needed.
- The old whitespace check turned runs of spaces into one space, so it missed a space added where there was none. It now ignores spaces completely, and `.gitignore` rules are compared with the patterns already there.
- A refused fix was still sent to the report writer, so the page could show a fix that never shipped. It isn't any more.
- `git diff` says nothing about a file git doesn't know, so a brand new `.gitignore` looked like "changed nothing" and was dropped. The sandbox now marks it with `git add -N` first.
- Local checks: 18 tests, typecheck and build.

## Dec 25: prove the fix

- Asked what a reviewer would ask of any fix: did you run the tests? Now the sandbox runs the repo's own tests, applies the fix and runs them again. Worse means refused and undone. Tests that already failed don't block a fix that adds no new failures.
- A refusal goes back to the agent with the reason, once. If the second try fails too, the roast is served without a fix and the page says why each one was refused.
- Tests that still pass show a fix did no harm, not that it helped. So for a code fix the agent can send a small check. It runs on the fixed code, then on the old code, and only pass then fail counts.
- The fix used to live only in our Entire repo, behind a login. It now downloads as a patch.
- The Daytona default image doesn't promise Node, and one public report says "npm failed". The sandbox now gets Node and npm from the npm registry when they're missing. Ran the same commands on is-odd, is-number, commander.js, cors and escape-string-regexp with Node hidden: all five installed and ran.
- Local checks: 34 tests, typecheck, build and a browser at phone and laptop size.

## Dec 26: what the first live roast showed

- jonschlinkert/sort-asc crashes when you sort numbers (`a.localeCompare is not a function`). The agent found it, fixed it, the repo's test passed before and after and Entire's review passed. Applied the patch by hand to a clean clone: numbers sort now.
- The log said "Added Node to the sandbox", so the default image really has none. JavaScript repos roasted before Dec 25 never had their tests run.
- The agent left out the check that proves the bug. It had used its four turns, and the check was one optional field in a long answer. Now it gets its own short question, with the old and new file, and one more go with the reason if the check is turned down.
- The home page totals sat at 0 until you scrolled to them, which is what a crawler or a judging agent would read. The real numbers are there from the start now.
- Local checks: 37 tests, typecheck, build and a browser at two sizes. The new question to the agent has not run live yet.

## Dec 26: the design

- Took a picture of the whole page without scrolling, the way a crawler or a judging agent would. Everything under the first screen was blank, because sections faded in on scroll. They now move into place but are never hidden.
- The right half of the first screen was empty. It now holds a real run: the roast with a play button, and the old code turning into the fixed code behind a line of fire. The line can be dragged, also from the keyboard.
- Word timing without a transcript with times: the browser reads the recording, finds the pauses and spreads the words over the speech in between, longer words taking longer. It's an estimate, so a word can be slightly early or late.
- Git lists the last line as removed and added when only the file's final newline changed. The new view shows it as unchanged.
- The run page said the score, the verdict and the roast twice. The report keeps to what else it found.
- Local checks: 42 tests, typecheck, build and a browser at seven widths from 360 to 1920 px, with and without reduced motion.

## Dec 27: the first check that went from red to green

- Roasted jonschlinkert/sort-asc again on the live site. The agent wrote a check, it failed on the old code and passed on the fixed code, and the page said "Broken before. Works now." The roast, the fix and both checks took about 20 seconds, before the voice and Entire's review.
- The fix's description showed the agent changing its mind: it began with a `.gitignore` idea, then "Wait, index.js uses localeCompare". The old rule kept the first two sentences, which was the wrong two. Now everything before a change of mind is dropped, on old runs too.
- The question that asks for the check has both versions of the file in view, so it now also writes the one-line description.
- Some networks block the live connection. The page now shows the last answer it got over a plain request.
- Signing out landed on a WorkOS error page, because the project has no homepage set there. The app now ends the session in the background and returns to its own home page.
- The before and after view marked `};` as changed when only the file's last newline had, and left a gap where a line was replaced. A replaced line now shares its place with the line that took over.
- Local checks: 45 tests, typecheck, build and a browser at phone and laptop size.
- On a phone, words in the report's number boxes ("JS / Markdown") were cut off. They wrap in a smaller size now, and four boxes sit two by two.
- Sign out checked in a browser with a made-up session: one sign out call, back on the home page, signed out.
- The run page has a Save voice button, so the spoken roast can be kept as a sound file. Checked in a browser at phone and laptop size.
- Took the spoken roast out: the player, the Save voice button, the Voice step and the AssemblyAI call. It was a gimmick next to the fix and its proof. The written roast stays, new runs make no audio and older runs open without it.

## Dec 27, evening: the fix that needed fixing

- A review of the Sentry post asked for harder numbers than one run before and one after. Going over the report's read loop for that turned up a bug: when the last model lost the race against the 20 second timer, its waiting read was dropped and a second one started, so the first chunk went to nobody. `npm run bench` shows it on 30 made-up schedules: 6 reports lost their beginning. Now each model has one reader (`server/stream.ts`).
- The same loop called the first network chunk the first token. That chunk can hold metadata and no text. Headers, first chunk and first word are three numbers in Sentry now.
- Put the old way and the new way next to each other on the live app, every two minutes, each call with its own trace. Round 3 had a great time and a red span: Flash silent, Flash-Lite broke off in the middle of a word and nobody was left to ask, because both had been asked. The page counted it as a success. Now a model that broke off can be asked again and an unfinished report counts as failed. Rounds 6 to 10 ran with that in.
- The agent read one file a turn, and every turn sends the whole conversation again. It reads them together now, and what it has seen isn't on offer.
- In the 10 rounds where Flash could be asked, half the reports began within 31 seconds the old way and 6.4 the new way, and the slowest took 154 against 8.2. The new way failed once in 10, the half report of round 3, and the old way was faster twice. Then the experiment had used up Flash's free quota for the day, so 14 more rounds only compared Flash-Lite with itself. They came out even and are counted apart. Every round is in `docs/experiment.md`. On the agent side, 19 rounds each: 4.0 model turns down to 2.3, a median of 5,834 tokens down to 3,177 and 12 repeat reads down to 0. Three runs failed on each side.
- Sentry also has a trap I nearly fell into: `roast.report.first_word_ms` counts from the winning model's own request, so it leaves out the 6 seconds spent on the silent one. The numbers here use `gen_ai.response.time_to_first_token`, which counts from when the report was asked for.
- `/walkthrough.mp4` on the site walks through the round 3 bug in 90 seconds, from the trace to the test.
- Local checks: 63 tests, typecheck, build and a browser at phone and laptop size.
