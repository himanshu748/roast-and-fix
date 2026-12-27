import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { SseText, firstToSpeak } from "../server/stream.ts";
import { streamReport } from "../server/report.ts";
import { play, type Script } from "../server/fakeGemini.ts";

const realFetch = globalThis.fetch;
const realModel = process.env.GEMINI_MODEL;
let scripts: Record<string, Script[]> = {};
let asked: string[] = [];
process.env.GEMINI_API_KEY = "test";
delete process.env.GEMINI_MODEL;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const model = String(url).match(/models\/([^:]+):/)![1];
  asked.push(model);
  return play(scripts[model].shift()!, init?.signal);
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
  if (realModel) process.env.GEMINI_MODEL = realModel;
});
beforeEach(() => { scripts = {}; asked = []; });

const input = { repoUrl: "https://github.com/a/b", lang: "en" as const, roast: {}, checks: "" };
const report = (hedgeMs = 40) => streamReport(input, async () => {}, { hedgeMs, only: ["slow", "fast"] });

test("a slow model keeps its first chunk when it is the one that delivers", async () => {
  // The old loop lost "A" here: the timer won, and the read that was waiting for it was thrown away.
  scripts = { slow: [{ headersAt: 5, chunks: [[90, "A"], [110, "B"], [120, "C"]] }], fast: [{ status: 503, headersAt: 5, chunks: [] }] };
  const got = await report();
  assert.equal(got.text, "ABC");
  assert.equal(got.model, "slow");
});

test("a silent model is not waited for: the next one is asked and the first to speak wins", async () => {
  scripts = { slow: [{ headersAt: 5, chunks: [[2000, "late"]] }], fast: [{ headersAt: 5, chunks: [[20, "quick"], [30, " one"]] }] };
  const got = await report();
  assert.equal(got.text, "quick one");
  assert.deepEqual(asked, ["slow", "fast"]);
  assert.ok(got.firstWordMs >= 40 && got.firstWordMs < 500, String(got.firstWordMs));
});

test("a quick model is the only one asked", async () => {
  scripts = { slow: [{ headersAt: 1, chunks: [[5, "hi"]] }] };
  assert.equal((await report(200)).text, "hi");
  assert.deepEqual(asked, ["slow"]);
});

test("a first chunk with no text in it is not the first word", async () => {
  scripts = { slow: [{ headersAt: 5, chunks: [[10, ""], [80, "words"]] }] };
  const { marks } = await report(1000);
  assert.ok(marks.headers <= marks.chunk && marks.chunk < marks.word, JSON.stringify(marks));
  assert.ok(marks.word - marks.chunk >= 40);
});

test("a report that breaks off is written again by another model", async () => {
  scripts = { slow: [{ headersAt: 1, chunks: [[5, "half a rep"]], cutOff: true }], fast: [{ headersAt: 1, chunks: [[5, "the whole report"]] }] };
  const got = await report(1000);
  assert.equal(got.text, "the whole report");
  assert.deepEqual(asked, ["slow", "fast"]);
});

test("a report that breaks off when everybody has been asked is asked for again", async () => {
  // Round 3 of the live experiment: Flash said nothing, Flash-Lite stopped in the middle of a word and nobody was left to ask.
  scripts = {
    slow: [{ headersAt: 5, chunks: [[2000, "late"]] }],
    fast: [{ headersAt: 1, chunks: [[5, "Modul"]], cutOff: true }, { headersAt: 1, chunks: [[5, "Modularity"], [8, " Overkill"]] }],
  };
  const got = await report();
  assert.equal(got.text, "Modularity Overkill");
  assert.deepEqual(asked, ["slow", "fast", "fast"]);
  assert.deepEqual([got.complete, got.restarts], [true, 1]);
});

test("while a report is written again, the visitor keeps what was already there", async () => {
  scripts = { slow: [{ headersAt: 1, chunks: [[5, "a long first half"]], cutOff: true }], fast: [{ headersAt: 1, chunks: [[400, "a"], [800, " long first half and the rest"]] }] };
  const saved: string[] = [];
  const got = await streamReport(input, async (t) => void saved.push(t), { hedgeMs: 5000, only: ["slow", "fast"] });
  assert.deepEqual(saved, ["a long first half", "a long first half and the rest", "a long first half and the rest"].slice(0, saved.length));
  assert.equal(got.text, "a long first half and the rest");
});

test("if the second try fails as well, what was written stays", async () => {
  scripts = { slow: [{ headersAt: 1, chunks: [[5, "half a rep"]], cutOff: true }], fast: [{ status: 503, headersAt: 1, chunks: [] }] };
  scripts.slow.push({ status: 503, headersAt: 1, chunks: [] });
  const got = await report(1000);
  assert.equal(got.text, "half a rep");
  assert.equal(got.complete, false);
});

test("a report nobody could write is an error", async () => {
  scripts = { slow: [{ status: 503, headersAt: 1, chunks: [] }], fast: [{ status: 503, headersAt: 1, chunks: [] }] };
  await assert.rejects(report(1000), /busy/);
});

test("losing models are cancelled once the answer is in, not before", async () => {
  const signals: AbortSignal[] = [];
  const s: Script[] = [{ headersAt: 1, chunks: [[5000, "late"]] }, { headersAt: 1, chunks: [[5, "first"]] }];
  const { talk, stop } = await firstToSpeak(async (signal) => {
    signals.push(signal);
    return { model: `m${signals.length}`, res: await play(s[signals.length - 1], signal) };
  }, { hedgeMs: 20 });
  assert.equal(talk.model, "m2");
  assert.deepEqual(signals.map((x) => x.aborted), [false, false]);
  await talk.rest(async () => {});
  stop();
  assert.equal(signals[0].aborted, true);
});

test("events split inside a letter, and a last line with no line break, are read whole", () => {
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "भून दिया" }] }, finishReason: "STOP" }] })}`);
  const sse = new SseText();
  for (const b of bytes) sse.push(new Uint8Array([b]));
  sse.push();
  assert.equal(sse.text, "भून दिया");
  assert.equal(sse.finish, "STOP");
});
