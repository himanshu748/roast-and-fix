import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { alreadyGiven, roastRepo, toolsFor, writeCheck, type RoastResult, type Verdict } from "../server/agent.ts";

// The agent loop against a scripted Gemini, so the second try can be checked without spending quota.
const realFetch = globalThis.fetch;
let replies: (object | number)[] = [];
let asked: any[] = [];
process.env.GEMINI_API_KEY = "test";
process.env.GEMINI_MODEL = "gemini-test";
globalThis.fetch = (async (_url: string, init?: RequestInit) => {
  asked.push(JSON.parse(String(init?.body)));
  const next = replies.shift();
  if (next === undefined || typeof next === "number") return new Response("no", { status: next ?? 400 });
  return Response.json({ candidates: [{ content: { parts: [{ functionCall: next }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
}) as typeof fetch;
after(() => void (globalThis.fetch = realFetch));
beforeEach(() => { replies = []; asked = []; });

const submit = (path: string, verdict = "Fine") => ({
  name: "submit_roast",
  args: { verdict, score: 50, roast_english: "ha", issues: [], fix: { path, explanation: "x", new_content: "y" } } satisfies RoastResult,
});
const run = (tryFix: () => Promise<Verdict>) => roastRepo({} as never, "https://github.com/a/b", "", "", "en", async () => {}, tryFix);

test("an accepted fix is returned at once", async () => {
  replies = [submit("a.js")];
  const got = await run(async () => null);
  assert.equal(got.result.fix?.path, "a.js");
  assert.equal(asked.length, 1);
});
test("a refused fix goes back to the agent with the reason, and the second one ships", async () => {
  replies = [submit("a.js"), submit("b.js")];
  let n = 0;
  const got = await run(async () => (n++ ? null : { why: "it broke the repo's own tests", again: true }));
  assert.equal(got.result.fix?.path, "b.js");
  assert.match(JSON.stringify(asked[1].contents.at(-1)), /broke the repo's own tests/);
  assert.equal(got.usage.input, 20);
});
test("two refusals serve the roast without a fix", async () => {
  replies = [submit("a.js", "First"), submit("b.js")];
  let n = 0;
  const got = await run(async () => ({ why: "it changed a link", again: n++ === 0 }));
  assert.equal(got.result.fix, null);
  assert.equal(got.result.verdict, "First");
});
test("a model that fails on the second try doesn't lose the roast", async () => {
  replies = [submit("a.js", "Kept"), 400];
  const got = await run(async () => ({ why: "it changed a link", again: true }));
  assert.equal(got.result.fix, null);
  assert.equal(got.result.verdict, "Kept");
});
test("a model that never answers still fails the run", async () => {
  replies = [400];
  await assert.rejects(run(async () => null), /Gemini 400/);
});

test("the check is asked for on its own, and a refusal reason goes with the second ask", async () => {
  replies = [{ name: "submit_check", args: { code: "one" } }, { name: "submit_check", args: { code: "two" } }];
  const change = { path: "a.js", old: "OLD", next: "NEW" };
  assert.equal((await writeCheck(change, "fixes it")).code, "one");
  assert.equal((await writeCheck(change, "fixes it", { code: "one", why: "it passes on the old code too" })).code, "two");
  const ask = JSON.stringify(asked[1].contents);
  assert.match(ask, /OLD/);
  assert.match(ask, /it passes on the old code too/);
  assert.deepEqual(asked[1].toolConfig.functionCallingConfig.allowedFunctionNames, ["submit_check"]);
});

const CONTEXT = "== files\nREADME.md\nindex.js\nlib/a.js\nlogo.png\npackage-lock.json\n== README.md\nhello\n== index.js\nmodule.exports = 1\n";
const call = (name: string, args = {}) => ({ name, args });

test("the agent is only offered files it hasn't been shown", () => {
  const tools = toolsFor(alreadyGiven(CONTEXT));
  assert.deepEqual(tools.map((t) => t.name), ["read_files", "grep", "submit_roast"]);
  assert.deepEqual((tools[0].parameters.properties.paths as any).items.enum, ["lib/a.js"]);
});
test("with every file already shown there is nothing left to read", () => {
  assert.deepEqual(toolsFor(alreadyGiven("== files\na.js\n== a.js\n1\n")).map((t) => t.name), ["grep", "submit_roast"]);
});
test("a file cut off with the message doesn't count as shown", () => {
  assert.ok(!alreadyGiven(CONTEXT, true).files.has("index.js"));
  assert.ok(alreadyGiven(CONTEXT, true).files.has("README.md"));
});
test("a turn spent only on things it had is followed by the roast", async () => {
  replies = [call("read_files", { paths: ["./index.js"] }), submit("a.js")];
  const got = await roastRepo({} as never, "https://github.com/a/b", "", CONTEXT);
  assert.equal(got.repeats, 1);
  assert.equal(got.turns, 2);
  assert.equal(asked[1].toolConfig.functionCallingConfig.mode, "ANY");
});
test("a file is offered once", async () => {
  replies = [call("read_files", { paths: ["lib/a.js"] }), submit("a.js")];
  await roastRepo({ read: async () => "module.exports = 2" } as never, "https://github.com/a/b", "", CONTEXT);
  assert.ok(asked[0].tools[0].functionDeclarations.some((t: any) => t.name === "read_files"));
  assert.ok(!asked[1].tools[0].functionDeclarations.some((t: any) => t.name === "read_files"));
});
test("files are read together, and once all of them are read the roast is next", async () => {
  const context = "== files\na.js\nb.js\nc.js\n== a.js\n1\n";
  replies = [call("read_files", { paths: ["b.js", "c.js"] }), submit("a.js"), submit("b.js")];
  let tries = 0;
  const got = await roastRepo({ read: async (p: string) => `text of ${p}` } as never, "https://github.com/a/b", "", context, "en", undefined, async () => (tries++ ? null : { why: "it breaks the tests", again: true }));
  assert.equal(got.reads, 2);
  assert.match(JSON.stringify(asked[1].contents), /text of b\.js.*text of c\.js/);
  assert.deepEqual(asked[1].toolConfig.functionCallingConfig.allowedFunctionNames, ["submit_roast"]);
  // Having to submit early doesn't cost the agent its second try at a refused fix.
  assert.equal(got.result.fix?.path, "b.js");
  assert.equal(got.turns, 3);
});
