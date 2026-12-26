import { Sentry } from "./sentry";
import type { RoastSandbox } from "./sandbox";
import { gemini } from "./gemini";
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
roast_english: 4-6 punchy sentences, under 600 characters, so a voice can read it aloud.
score: 0-100 for code health. verdict: a 3-6 word headline.`;

const HINDI = `\nAlso fill roast_hindi: the same roast in natural spoken Hindi written in Devanagari, under 600 characters.`;

const TOOLS = [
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
  if (name === "read_file") return `Reading ${String(args?.path ?? "a file").slice(0, 80)}`;
  if (name === "grep") return `Searching for ${String(args?.pattern ?? "").slice(0, 40)}`;
  if (name === "list_files") return `Listing ${args?.dir ? String(args.dir).slice(0, 60) : "the repo"}`;
  return name;
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

/**
 * What the pipeline already pasted into the first message: the file list (if it wasn't cut)
 * and every file shown whole. Sentry's AI spans showed the agent calling list_files and
 * read_file on README.md anyway, and each of those calls re-sent the whole growing
 * conversation, so one run went 3K -> 3.1K -> 8.1K input tokens for nothing new.
 */
export function alreadyGiven(context: string) {
  const files = new Set<string>();
  let fullList = false;
  for (const part of context.split(/^== /m).slice(1)) {
    const nl = part.indexOf("\n");
    const head = (nl < 0 ? part : part.slice(0, nl)).trim();
    const body = nl < 0 ? "" : part.slice(nl + 1);
    if (head === "files") fullList = body.trim().split("\n").length < 200;
    else if (!body.includes("[cut by the tool")) files.add(head.replace(/^\.\//, ""));
  }
  return { files, fullList };
}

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
) {
  const system = lang === "hi" ? SYSTEM + HINDI : SYSTEM;
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  let model = process.env.GEMINI_MODEL ?? "auto";
  const usage = { input: 0, output: 0 };
  const given = alreadyGiven(context);
  const contents: Content[] = [
    {
      role: "user",
      parts: [
        {
          text: `Repo: ${repoUrl}\n\nWhat I read from the repo:\n${context.slice(0, 24000)}\n\nOutput of the checks I ran in the sandbox:\n${checks.slice(-4000)}`,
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
        "gen_ai.provider.name": "gcp.gemini",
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
      const finish = (result: RoastResult) => {
        agentSpan.setAttributes({
          "gen_ai.usage.input_tokens": usage.input,
          "gen_ai.usage.output_tokens": usage.output,
          "gen_ai.output.messages": JSON.stringify([
            { role: "assistant", parts: [{ type: "text", content: String(result?.verdict ?? "") }] },
          ]),
        });
        return { result, usage, model };
      };
      try {
        for (let turn = 0; turn < MAX_TURNS; turn++) {
          const lastTurn = turn === MAX_TURNS - 1 || Date.now() - started > 4 * 60_000;
          if (turn > 0) await onStep(lastTurn ? "The agent is writing the roast" : "The agent is thinking about what it found");
          const data = await Sentry.startSpan(
            {
              op: "gen_ai.chat",
              name: `chat ${model}`,
              attributes: {
                "gen_ai.operation.name": "chat",
                "gen_ai.request.model": model,
                "gen_ai.provider.name": "gcp.gemini",
                "gen_ai.agent.name": AGENT,
                "gen_ai.system_instructions": system,
                "gen_ai.tool.definitions": JSON.stringify(TOOLS.map((t) => ({ name: t.name, description: t.description }))),
              },
            },
            async (span) => {
              const call = await gemini(key, "generateContent", {
                systemInstruction: { parts: [{ text: system }] },
                contents,
                tools: [{ functionDeclarations: TOOLS }],
                toolConfig: {
                  functionCallingConfig: lastTurn
                    ? { mode: "ANY", allowedFunctionNames: ["submit_roast"] }
                    : { mode: "AUTO" },
                },
                generationConfig: { temperature: 0.8 },
              }, onStep);
              const res = call.res;
              model = call.model;
              span.setAttribute("gen_ai.request.model", model);
              // The agent span was opened before the fallback picked a model, so it said "gemini-flash"
              // while every chat under it ran on something else. Keep it honest.
              agentSpan.setAttributes({ "gen_ai.request.model": model, "gen_ai.response.model": model });
              if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
                const path = String(args?.path ?? "").replace(/^\.\//, "");
                const dir = String(args?.dir ?? "").replace(/^\.?\/?$/, "");
                const dupe =
                  (name === "read_file" && given.files.has(path)) || (name === "list_files" && !dir && given.fullList);
                span.setAttribute("roast.tool.already_in_context", dupe);
                if (dupe) {
                  const out =
                    name === "list_files"
                      ? "The full file list is already in the first message. Use it."
                      : `${path} is already in the first message, whole. Use that copy; it counts as read.`;
                  span.setAttribute("gen_ai.tool.call.result", out);
                  return out;
                }
                await onStep(describe(name, args));
                const out = await withTimeout(runTool(box, name, args), 45_000, `${name} took too long`).catch(
                  (e: Error) => `Tool failed: ${e.message}`,
                );
                span.setAttribute("gen_ai.tool.call.result", out.slice(0, 1000));
                return out;
              },
            );
            responses.push({ functionResponse: { name, response: { output } } });
          }
          contents.push({ role: "user", parts: responses });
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

const CHECK_SYSTEM = `You prove that a code fix works. You get one file before and after the fix. Write one short script that runs the code, passes on the new version and fails on the old one.
JavaScript: CommonJS, run with node from the repo root. Load the code with require(process.cwd() + "/path/to/file") and use node:assert. Python: run with python3 from the repo root, import the module and use assert.
Use the exact input that was broken before. Never read the source file's text, never use the network, and use nothing but the standard library and the repo itself. Keep it under 20 lines.`;

/** Asks for the red to green script on its own, because the agent often leaves it out of a long answer. */
export async function writeCheck(
  change: Change,
  explanation: string,
  last?: { code: string; why: string },
): Promise<{ code: string; usage: { input: number; output: number } }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const ask = `File: ${change.path}\nWhat the fix does: ${explanation}\n\n== old version\n${change.old}\n\n== new version\n${change.next}${
    last ? `\n\nYour last script was turned down: ${last.why}\n\n== last script\n${last.code}` : ""
  }`;
  return Sentry.startSpan(
    {
      op: "gen_ai.chat",
      name: "chat check",
      attributes: { "gen_ai.operation.name": "chat", "gen_ai.provider.name": "gcp.gemini", "gen_ai.agent.name": AGENT, "roast.check.retry": Boolean(last) },
    },
    async (span) => {
      const { res, model } = await gemini(key, "generateContent", {
        systemInstruction: { parts: [{ text: CHECK_SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: ask }] }],
        tools: [{ functionDeclarations: [{ name: "submit_check", description: "Submit the script.", parameters: { type: "OBJECT", properties: { code: { type: "STRING" } }, required: ["code"] } }] }],
        toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["submit_check"] } },
        generationConfig: { temperature: 0.2 },
      });
      if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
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
      return { code: String(parts.find((p) => p.functionCall)?.functionCall?.args?.code ?? ""), usage };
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

/** Keeps a fix explanation to its first two sentences, so the agent's working notes never reach the page. */
export function tidyExplanation(text: string | undefined): string {
  if (!text) return "";
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const firstPara = lines.find((l) => !/^(okay|ok|let me|i will|i'll|first|now|wait|hmm|thinking)\b/i.test(l)) ?? lines[0] ?? "";
  // Split only where a stop is followed by a space or the end, so ".eslintcache" or "v1.2" stay whole.
  const sentences = firstPara.split(/(?<=[.!?])\s+/).filter(Boolean);
  return sentences.slice(0, 2).join(" ").trim().slice(0, 300);
}
