import { Sentry } from "./sentry";
import type { RoastSandbox } from "./sandbox";
import { askModel, modelKey, providerName, defaultModel } from "./llm";
import type { Change, Fix } from "./proof";

const AGENT = "Roast and Fix agent";

export type RoastResult = {
  verdict: string;
  score: number;
  roast_english: string;
  roast_hindi?: string;
  issues: { title: string; severity: string; file?: string }[];
  fix: Fix | null;
};

/** null when the fix may ship, or why it may not and whether the agent gets another go. */
export type Verdict = { why: string; again: boolean } | null;

const SYSTEM = `You are the Roast and Fix agent. A developer pasted a public GitHub repo.
1. You already have the file list, the README, the manifest, the main source file and the check output below. Read at most two more files with the tools, and only if you need them. A line saying a file was cut by the tool means the file goes on: that is never a bug to roast or fix.
2. Roast it like a friendly Indian stand-up comic: funny, specific to THIS code, no slurs, no profanity. Roast the code, never a person: don't name or joke about the author, maintainers or users. No jokes about anyone's love life, looks, family or job. Roast the code only: never mention who wrote it or how many packages they publish.
3. Pick exactly ONE small, safe, real improvement you can make by rewriting a single text file. Look for a real bug or a missing input check in the source first, then a wrong or broken README example, then a typo in docs, and a missing .gitignore entry only as a last resort. Read the whole file first (a file shown whole above counts as read, so don't fetch it again), and pick a file under 12,000 characters. The fix must change something that matters: never only reorder, reformat, move lines or change spaces, and never add a line that is already in the file or an ignore rule that an existing pattern already covers. If nothing qualifies, fix a real typo or unclear sentence in the README.
4. Call submit_roast once. new_content must be the COMPLETE new file content, not a diff. Keep the rest of the file byte-for-byte the same. The fix is tried at once: the repo's own tests run again, and a fix that breaks them or changes nothing useful is refused and you may get one more try.
5. When the fix changes how JavaScript or Python code behaves, also send proof_script: a short script, run from the repo root, that exits 0 when the fix works and throws or exits non-zero on the old code. For JavaScript write CommonJS and load the package with require(process.cwd()) or require(process.cwd() + "/path/to/file"). Use only assert and the repo itself. Leave proof_script out for docs and config.
roast_english: 4-6 punchy sentences, under 600 characters, so it reads in one go.
score: 0-100 for code health. verdict: a 3-6 word headline.`;

const TOGETHER = `\nEvery call sends this whole conversation again, so read everything you want in one read_files call.`;
const HINDI = `\nAlso fill roast_hindi: the same roast in natural spoken Hindi written in Devanagari, under 600 characters.`;

type Tool = { name: string; description: string; parameters: { type: string; properties: Record<string, unknown>; required?: string[] } };
const TOOLS: Tool[] = [
  {
    name: "list_files",
    description: "List files in the repo (git ls-files), optionally under a folder.",
    parameters: { type: "OBJECT", properties: { dir: { type: "STRING" } } },
  },
  {
    name: "read_file",
    description: "Read one text file from the repo. Large files are cut at 12k characters.",
    parameters: { type: "OBJECT", properties: { path: { type: "STRING" } }, required: ["path"] },
  },
  {
    name: "read_files",
    description: "Read text files from the repo, all the ones you need in one call. Large files are cut at 12k characters.",
    parameters: { type: "OBJECT", properties: { paths: { type: "ARRAY", items: { type: "STRING" } } }, required: ["paths"] },
  },
  {
    name: "grep",
    description: "Search the repo with git grep -n. Returns at most 80 lines.",
    parameters: { type: "OBJECT", properties: { pattern: { type: "STRING" } }, required: ["pattern"] },
  },
  {
    name: "submit_roast",
    description: "Submit the final roast and the one fix. Call exactly once, at the end.",
    parameters: {
      type: "OBJECT",
      properties: {
        verdict: { type: "STRING" },
        score: { type: "NUMBER" },
        roast_english: { type: "STRING" },
        roast_hindi: { type: "STRING" },
        issues: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              title: { type: "STRING" },
              severity: { type: "STRING", enum: ["low", "medium", "high"] },
              file: { type: "STRING" },
            },
            required: ["title", "severity"],
          },
        },
        fix: {
          type: "OBJECT",
          properties: {
            path: { type: "STRING" },
            explanation: { type: "STRING", description: "One or two plain sentences on what changed and why. No reasoning steps." },
            new_content: { type: "STRING" },
            proof_script: { type: "STRING", description: "Optional. A short script that passes only when the fix works. Code fixes only." },
          },
          required: ["path", "explanation", "new_content"],
        },
      },
      required: ["verdict", "score", "roast_english", "issues", "fix"],
    },
  },
];

type Part = { text?: string; functionCall?: { name: string; args: any }; functionResponse?: any };
type Content = { role: "user" | "model"; parts: Part[] };

function describe(name: string, args: any) {
  if (name === "read_files") return `Reading ${pathsOf(args).slice(0, 3).join(", ").slice(0, 90) || "files"}`;
  if (name === "read_file") return `Reading ${String(args?.path ?? "a file").slice(0, 80)}`;
  if (name === "grep") return `Searching for ${String(args?.pattern ?? "").slice(0, 40)}`;
  if (name === "list_files") return `Listing ${args?.dir ? String(args.dir).slice(0, 60) : "the repo"}`;
  return name;
}

const pathsOf = (args: any) => [args?.paths ?? args?.path ?? []].flat().map((p) => String(p).replace(/^\.\//, "")).slice(0, 5);

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

/**
 * What the pipeline already pasted into the first message: the file list (if it wasn't cut)
 * and every file shown whole. Sentry's AI spans showed the agent calling list_files and
 * read_file on README.md anyway, and each of those calls re-sent the whole growing
 * conversation, so one run went 3K -> 3.1K -> 8.1K input tokens for nothing new.
 */
export function alreadyGiven(context: string, cut = false) {
  const files = new Set<string>();
  let fullList = false;
  let list: string[] = [];
  // If the message itself was cut, its last part isn't whole.
  for (const part of context.split(/^== /m).slice(1, cut ? -1 : undefined)) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const body = nl < 0 ? "" : part.slice(nl + 1);
    if (head === "files") {
      list = body.trim().split("\n").filter(Boolean);
      fullList = list.length < 200;
    } else if (!body.includes("[cut by the tool")) files.add(head.replace(/^\.\//, ""));
  }
  return { files, fullList, list };
}

const UNREADABLE = /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|eot|mp[34]|wav|pdf|zip|gz|lock|map|min\.js)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i;

/**
 * The tools worth offering on this turn. Answering a repeat read with a short note made it cheap to
 * serve, but the model had still spent a whole turn asking. So what it already has isn't on offer:
 * no list_files once it holds the full list, and only paths it hasn't seen can be read. Every turn
 * sends the whole conversation again, so files are read together and not one a turn.
 */
export function toolsFor(given: ReturnType<typeof alreadyGiven>) {
  const tools = TOOLS.filter((t) => t.name !== "read_file");
  if (!given.fullList) return tools;
  const left = unread(given);
  return tools.flatMap((t) => {
    if (t.name === "list_files" || (t.name === "read_files" && !left.length)) return [];
    if (t.name !== "read_files" || left.length > 60) return [t];
    return [{ ...t, description: `${t.description} Only files you haven't been shown are listed.`, parameters: { ...t.parameters, properties: { paths: { type: "ARRAY", items: { type: "STRING", enum: left } } } } }];
  });
}
/** What the agent could do until Dec 27, kept for the before side of the experiment. */
const OLD_TOOLS = TOOLS.filter((t) => t.name !== "read_files");

const unread = (given: ReturnType<typeof alreadyGiven>) => given.list.filter((f) => !given.files.has(f) && !UNREADABLE.test(f));

async function runTool(box: RoastSandbox, name: string, args: any): Promise<string> {
  switch (name) {
    case "list_files": {
      const dir = String(args?.dir ?? "").replace(/[^\w./-]/g, "");
      const r = await box.sh(`git ls-files ${dir ? `-- '${dir}'` : ""} | head -300`);
      return r.out || "(no files)";
    }
    case "read_file": {
      const path = String(args?.path ?? "");
      if (path.includes("..")) return "Refused: path escapes the repo";
      try {
        const text = await box.read(path);
        return text.length > 12000 ? `${text.slice(0, 12000)}\n…(cut)` : text;
      } catch (e) {
        return `Could not read ${path}: ${(e as Error).message}`;
      }
    }
    case "read_files": {
      const texts = await Promise.all(pathsOf(args).map(async (path) => `== ${path}\n${await runTool(box, "read_file", { path })}`));
      return texts.join("\n\n") || "No paths given";
    }
    case "grep": {
      const pattern = String(args?.pattern ?? "").replace(/'/g, "");
      const r = await box.sh(`git grep -n -I -e '${pattern}' | head -80`);
      return r.out || "(no matches)";
    }
    default:
      return `Unknown tool ${name}`;
  }
}

/**
 * A small hand-rolled tool loop on the Gemini REST API, traced with Sentry's
 * Agent Tracing conventions: one gen_ai.invoke_agent span, a gen_ai.chat child
 * per model call and a gen_ai.execute_tool sibling per tool call.
 */
export async function roastRepo(
  box: RoastSandbox,
  repoUrl: string,
  checks: string,
  context: string,
  lang: "en" | "hi" = "en",
  onStep: (msg: string) => Promise<unknown> = async () => {},
  tryFix: (fix: Fix) => Promise<Verdict> = async () => null,
  { only, offerAll = false, arm }: { only?: string[]; offerAll?: boolean; arm?: string } = {},
) {
  const system = SYSTEM + (offerAll ? "" : TOGETHER) + (lang === "hi" ? HINDI : "");
  const key = modelKey();
  let model = defaultModel();
  const usage = { input: 0, output: 0 };
  const shown = context.slice(0, 24_000);
  const given = alreadyGiven(shown, shown.length < context.length);
  const seen = { turns: 0, repeats: 0, reads: 0 };
  const contents: Content[] = [
    {
      role: "user",
      parts: [
        {
          text: `Repo: ${repoUrl}\n\nWhat I read from the repo:\n${shown}\n\nOutput of the checks I ran in the sandbox:\n${checks.slice(-4000)}`,
        },
      ],
    },
  ];

  return Sentry.startSpan(
    {
      op: "gen_ai.invoke_agent",
      name: `invoke_agent ${AGENT}`,
      attributes: {
        "gen_ai.operation.name": "invoke_agent",
        "gen_ai.agent.name": AGENT,
        "gen_ai.request.model": model,
        "gen_ai.provider.name": providerName(),
        "gen_ai.input.messages": JSON.stringify([{ role: "user", parts: [{ type: "text", content: repoUrl }] }]),
      },
    },
    async (agentSpan) => {
      // The free Gemini tier can take a minute or more per call, and the whole roast has to fit
      // in one Convex action, so the agent gets a few turns and a time budget, then must submit.
      const started = Date.now();
      const MAX_TURNS = 4;
      // A roast whose fix was refused. It is served without a fix if the second try doesn't work out.
      let held: RoastResult | undefined;
      let wasted = false;
      const finish = (result: RoastResult) => {
        agentSpan.setAttributes({
          "gen_ai.usage.input_tokens": usage.input,
          "gen_ai.usage.output_tokens": usage.output,
          "roast.agent.turns": seen.turns,
          "roast.agent.reads": seen.reads,
          "roast.agent.repeat_reads": seen.repeats,
          ...(arm ? { "roast.bench.arm": arm } : {}),
          "gen_ai.output.messages": JSON.stringify([
            { role: "assistant", parts: [{ type: "text", content: String(result?.verdict ?? "") }] },
          ]),
        });
        return { result, usage, model, ...seen, traceId: agentSpan.spanContext().traceId };
      };
      try {
        for (let turn = 0; turn < MAX_TURNS; turn++) {
          // A turn that only asked for things it had is the last one it gets to spend that way, and an agent
          // that has just read everything there is has no reason to look around for another turn.
          const readAll = turn > 0 && given.fullList && !unread(given).length;
          const lastTurn = turn === MAX_TURNS - 1 || Date.now() - started > 4 * 60_000;
          const mustSubmit = lastTurn || (!offerAll && (wasted || readAll));
          const tools = offerAll ? OLD_TOOLS : toolsFor(given);
          seen.turns++;
          if (turn > 0) await onStep(mustSubmit ? "The agent is writing the roast" : "The agent is thinking about what it found");
          const data = await Sentry.startSpan(
            {
              op: "gen_ai.chat",
              name: `chat ${model}`,
              attributes: {
                "gen_ai.operation.name": "chat",
                "gen_ai.request.model": model,
                "gen_ai.provider.name": providerName(),
                "gen_ai.agent.name": AGENT,
                "gen_ai.system_instructions": system,
                "gen_ai.tool.definitions": JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description }))),
              },
            },
            async (span) => {
              const call = await askModel(key, "generateContent", {
                systemInstruction: { parts: [{ text: system }] },
                contents,
                tools: [{ functionDeclarations: tools }],
                toolConfig: {
                  functionCallingConfig: mustSubmit
                    ? { mode: "ANY", allowedFunctionNames: ["submit_roast"] }
                    : // Free text here is a turn with nothing in it, so a tool call is asked for.
                      { mode: offerAll ? "AUTO" : "ANY" },
                },
                generationConfig: { temperature: 0.8 },
              }, { note: onStep, only });
              const res = call.res;
              model = call.model;
              span.setAttribute("gen_ai.request.model", model);
              // The agent span was opened before the fallback picked a model, so it said "gemini-flash"
              // while every chat under it ran on something else. Keep it honest.
              agentSpan.setAttributes({ "gen_ai.request.model": model, "gen_ai.response.model": model });
              if (!res.ok) throw new Error(`${providerName() === "groq" ? "Groq" : "Gemini"} ${res.status}: ${(await res.text()).slice(0, 300)}`);
              const json = (await res.json()) as any;
              const inTok = json.usageMetadata?.promptTokenCount ?? 0;
              const outTok = (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0);
              usage.input += inTok;
              usage.output += outTok;
              const parts: Part[] = json.candidates?.[0]?.content?.parts ?? [];
              span.setAttributes({
                "gen_ai.response.model": json.modelVersion ?? model,
                "gen_ai.usage.input_tokens": inTok,
                "gen_ai.usage.output_tokens": outTok,
                "gen_ai.response.finish_reasons": JSON.stringify([json.candidates?.[0]?.finishReason ?? "unknown"]),
                "gen_ai.output.messages": JSON.stringify([
                  {
                    role: "assistant",
                    parts: parts.map((p) =>
                      p.functionCall
                        ? { type: "tool_call", name: p.functionCall.name }
                        : { type: "text", content: (p.text ?? "").slice(0, 2000) },
                    ),
                  },
                ]),
              });
              return parts;
            },
          );

          contents.push({ role: "model", parts: data });
          const calls = data.filter((p) => p.functionCall);
          if (!calls.length) {
            contents.push({ role: "user", parts: [{ text: "Use the tools, then call submit_roast." }] });
            continue;
          }
          const responses: Part[] = [];
          const repeatsBefore = seen.repeats;
          for (const { functionCall } of calls) {
            const { name, args } = functionCall!;
            if (name === "submit_roast") {
              const result = args as RoastResult;
              const verdict = result.fix?.path
                ? await Sentry.startSpan(
                    {
                      op: "gen_ai.execute_tool",
                      name: "execute_tool submit_roast",
                      attributes: {
                        "gen_ai.operation.name": "execute_tool",
                        "gen_ai.tool.name": "submit_roast",
                        "gen_ai.agent.name": AGENT,
                        "gen_ai.tool.call.arguments": JSON.stringify({ path: result.fix.path, explanation: result.fix.explanation }),
                      },
                    },
                    async (span) => {
                      const v = await tryFix(result.fix!);
                      span.setAttributes({
                        "gen_ai.tool.call.result": v ? `Refused: ${v.why}`.slice(0, 1000) : "Accepted",
                        "roast.fix.refused": Boolean(v),
                      });
                      return v;
                    },
                  )
                : null;
              if (!verdict) return finish(result);
              held ??= { ...result, fix: null };
              if (!verdict.again || lastTurn) return finish(held);
              responses.push({
                functionResponse: {
                  name,
                  response: { output: `Your fix was refused: ${verdict.why}\nPick a different fix that really helps, or repair this one, then call submit_roast again with everything.` },
                },
              });
              continue;
            }
            const output = await Sentry.startSpan(
              {
                op: "gen_ai.execute_tool",
                name: `execute_tool ${name}`,
                attributes: {
                  "gen_ai.operation.name": "execute_tool",
                  "gen_ai.tool.name": name,
                  "gen_ai.agent.name": AGENT,
                  "gen_ai.tool.call.arguments": JSON.stringify(args ?? {}),
                },
              },
              async (span) => {
                const paths = pathsOf(args);
                const dir = String(args?.dir ?? "").replace(/^\.?\/?$/, "");
                const dupe =
                  (/^read_files?$/.test(name) && paths.length > 0 && paths.every((p) => given.files.has(p))) || (name === "list_files" && !dir && given.fullList);
                span.setAttribute("roast.tool.already_in_context", dupe);
                if (dupe) {
                  seen.repeats++;
                  const out =
                    name === "list_files"
                      ? "The full file list is already in the first message. Use it."
                      : `${paths.join(", ")}: already in this conversation, whole. Use that copy; it counts as read.`;
                  span.setAttribute("gen_ai.tool.call.result", out);
                  return out;
                }
                await onStep(describe(name, args));
                const out = await withTimeout(runTool(box, name, args), 45_000, `${name} took too long`).catch(
                  (e: Error) => `Tool failed: ${e.message}`,
                );
                span.setAttribute("gen_ai.tool.call.result", out.slice(0, 1000));
                if (/^read_files?$/.test(name)) {
                  seen.reads += paths.length;
                  // Read whole, so it doesn't need reading again.
                  if (!offerAll && !/(^|\n)(Tool failed|Could not read|Refused)|…\(cut\)/.test(out)) for (const p of paths) given.files.add(p);
                }
                return out;
              },
            );
            responses.push({ functionResponse: { name, response: { output } } });
          }
          contents.push({ role: "user", parts: responses });
          wasted = seen.repeats - repeatsBefore === calls.length;
        }
      } catch (e) {
        // The roast is written; a model that gives up on the second try shouldn't lose it.
        if (!held) throw e;
        Sentry.captureException(e);
      }
      if (held) return finish(held);
      throw new Error("The agent never submitted a roast");
    },
  );
}

const CHECK_SYSTEM = `You prove that a code fix works. You get one file before and after the fix. Write one short script that runs the code, passes on the new version and fails on the old one. The same script is run twice in different snapshots, each containing exactly one version of the file. Assert only the expected fixed behavior; do not load or simulate an old version, compare two imports, or assert the opposite condition in the same script.
JavaScript: CommonJS, run with node from the repo root. Load the code with require(process.cwd() + "/path/to/file") and use node:assert. Python: run with python3 from the repo root, import the module and use assert.
Use the exact input that was broken before. Never read the source file's text, never use the network, and use nothing but the standard library and the repo itself. Keep it under 20 lines.
Also give a summary: one plain sentence that says what the new version does differently and why it matters, for a developer who sees only that line. No thinking out loud.`;

/** Asks for the red to green script on its own, because the agent often leaves it out of a long answer. */
export async function writeCheck(
  change: Change,
  explanation: string,
  last?: { code: string; why: string },
): Promise<{ code: string; summary?: string; usage: { input: number; output: number } }> {
  const key = modelKey();
  const ask = `File: ${change.path}\nWhat the fix does: ${explanation}\n\n== old version\n${change.old}\n\n== new version\n${change.next}${
    last ? `\n\nYour last script was turned down: ${last.why}\n\n== last script\n${last.code}` : ""
  }`;
  return Sentry.startSpan(
    {
      op: "gen_ai.chat",
      name: "chat check",
      attributes: { "gen_ai.operation.name": "chat", "gen_ai.provider.name": providerName(), "gen_ai.agent.name": AGENT, "roast.check.retry": Boolean(last) },
    },
    async (span) => {
      const { res, model } = await askModel(key, "generateContent", {
        systemInstruction: { parts: [{ text: CHECK_SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: ask }] }],
        tools: [{ functionDeclarations: [{ name: "submit_check", description: "Submit the script.", parameters: { type: "OBJECT", properties: { code: { type: "STRING" }, summary: { type: "STRING" } }, required: ["code", "summary"] } }] }],
        toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["submit_check"] } },
        generationConfig: { temperature: 0.2 },
      });
      if (!res.ok) throw new Error(`${providerName() === "groq" ? "Groq" : "Gemini"} ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const json = (await res.json()) as any;
      const usage = {
        input: json.usageMetadata?.promptTokenCount ?? 0,
        output: (json.usageMetadata?.candidatesTokenCount ?? 0) + (json.usageMetadata?.thoughtsTokenCount ?? 0),
      };
      span.setAttributes({
        "gen_ai.request.model": model,
        "gen_ai.response.model": json.modelVersion ?? model,
        "gen_ai.usage.input_tokens": usage.input,
        "gen_ai.usage.output_tokens": usage.output,
      });
      const parts: Part[] = json.candidates?.[0]?.content?.parts ?? [];
      const args = parts.find((p) => p.functionCall)?.functionCall?.args;
      return { code: String(args?.code ?? ""), summary: args?.summary ? String(args.summary) : undefined, usage };
    },
  );
}

/** Drops any roast sentence that names the repo's owner or author, or jokes about someone's love life. */
export function scrubPeople<T extends { verdict: string; roast_english: string; roast_hindi?: string }>(
  r: T,
  repoUrl: string,
  context: string,
): T {
  const names = new Set<string>();
  const owner = repoUrl.match(/github\.com\/([^/]+)/i)?.[1];
  if (owner) names.add(owner.toLowerCase());
  const author =
    context.match(/"author"\s*:\s*"([^"<(]+)/)?.[1] ?? context.match(/"author"\s*:\s*\{[^}]*?"name"\s*:\s*"([^"]+)"/)?.[1];
  if (author) {
    names.add(author.trim().toLowerCase());
    for (const w of author.split(/\s+/)) if (w.length >= 4) names.add(w.toLowerCase());
  }
  const bad = (sentence: string) => {
    const low = sentence.toLowerCase();
    return [...names].some((n) => n && low.includes(n)) || /relationship|girlfriend|boyfriend|\bex\b|dating|breakup|\b(he|she|his|her|him)\b/.test(low);
  };
  const clean = (text: string | undefined) => {
    if (!text) return text;
    const kept = (text.match(/[^.!?।]+[.!?।]*\s*/g) ?? [text]).filter((x) => !bad(x)).join("").trim();
    return kept || text;
  };
  return { ...r, verdict: clean(r.verdict) ?? r.verdict, roast_english: clean(r.roast_english) ?? r.roast_english, roast_hindi: clean(r.roast_hindi) };
}
