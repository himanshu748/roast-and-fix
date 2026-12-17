import { Sentry } from "./sentry";
import type { RoastSandbox } from "./sandbox";

const AGENT = "Roast and Fix agent";
const API = "https://generativelanguage.googleapis.com/v1beta";

export type RoastResult = {
  verdict: string;
  score: number;
  roast_english: string;
  roast_hindi?: string;
  issues: { title: string; severity: string; file?: string }[];
  fix: { path: string; explanation: string; new_content: string } | null;
};

const SYSTEM = `You are the Roast and Fix agent. A developer pasted a public GitHub repo.
1. Explore it with the tools (start with list_files, read the README and the main source files, look at the check output you were given).
2. Roast it like a friendly Indian stand-up comic: funny, specific to THIS code, never mean about the person, no slurs, no profanity.
3. Pick exactly ONE small, safe, real improvement you can make by rewriting a single text file (a bug, a missing null check, a broken README command, a typo in docs, a missing .gitignore entry). Read the whole file first.
4. Call submit_roast once. new_content must be the COMPLETE new file content, not a diff. Keep the rest of the file byte-for-byte the same.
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
            explanation: { type: "STRING" },
            new_content: { type: "STRING" },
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

/** Picks a free-tier Flash model unless GEMINI_MODEL says otherwise. */
export async function pickModel(key: string): Promise<string> {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL;
  const res = await fetch(`${API}/models?pageSize=200&key=${key}`);
  if (!res.ok) throw new Error(`Gemini list models ${res.status}`);
  const { models = [] } = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const usable = models
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => /flash/i.test(n) && !/(image|tts|audio|live|embed|preview|exp)/i.test(n));
  usable.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  if (!usable.length) throw new Error("No Gemini Flash model available for this key");
  return usable[0];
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
export async function roastRepo(box: RoastSandbox, repoUrl: string, checks: string, lang: "en" | "hi" = "en") {
  const system = lang === "hi" ? SYSTEM + HINDI : SYSTEM;
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");
  const model = await pickModel(key);
  const usage = { input: 0, output: 0 };
  const contents: Content[] = [
    {
      role: "user",
      parts: [{ text: `Repo: ${repoUrl}\n\nOutput of the checks I ran in the sandbox:\n${checks.slice(-5000)}` }],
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
      for (let turn = 0; turn < 10; turn++) {
        const lastTurn = turn === 9;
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
            const res = await fetch(`${API}/models/${model}:generateContent?key=${key}`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: system }] },
                contents,
                tools: [{ functionDeclarations: TOOLS }],
                toolConfig: {
                  functionCallingConfig: lastTurn
                    ? { mode: "ANY", allowedFunctionNames: ["submit_roast"] }
                    : { mode: "AUTO" },
                },
                generationConfig: { temperature: 0.8 },
              }),
            });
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
            agentSpan.setAttributes({
              "gen_ai.usage.input_tokens": usage.input,
              "gen_ai.usage.output_tokens": usage.output,
              "gen_ai.output.messages": JSON.stringify([
                { role: "assistant", parts: [{ type: "text", content: String(args?.verdict ?? "") }] },
              ]),
            });
            return { result: args as RoastResult, usage, model };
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
              const out = await runTool(box, name, args);
              span.setAttribute("gen_ai.tool.call.result", out.slice(0, 1000));
              return out;
            },
          );
          responses.push({ functionResponse: { name, response: { output } } });
        }
        contents.push({ role: "user", parts: responses });
      }
      throw new Error("The agent never submitted a roast");
    },
  );
}
