/**
 * npm run bench
 *
 * The same 30 model schedules, played to three versions of the report's read loop:
 *   wait     ask one model and wait, up to its 150 second limit (before Dec 21)
 *   cut      drop a model after 20 seconds and ask the next (Dec 21 to Dec 27)
 *   overlap  ask a second model after 6 seconds, first to speak wins (now, server/stream.ts)
 *
 * No network and no key. The schedules come from a fixed seed and copy the faults seen in production
 * traces: headers that never arrive, a body that opens with metadata and then goes silent, and now
 * and then both models holding their first chunk back at once. Faults are far more common here than in life,
 * so that every run of the script meets all of them. Time runs 50 times faster than life. This compares the loops
 * on equal terms. It says nothing about how often Gemini is slow; the live experiment does that.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { writeFileSync } from "node:fs";
import { play, type Script } from "../server/fakeGemini.ts";
import { streamReport } from "../server/report.ts";
import { percentile } from "../server/percentile.ts";

const SPEED = 50;
const RUNS = 30;
const PARTS = ["root = Report([v, s, f])\n", "v = Verdict(45)\n", "s = StatRow([a, b])\n", "f = Fix()\n"];
const WHOLE = PARTS.join("").trim();

let seed = 20261227;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a: number, b: number) => a + (b - a) * rnd();

type Kind = "healthy" | "no headers" | "silent body" | "both slow";
const talk = (headers: number, word: number, metadata = true): Script => ({
  headersAt: headers * 1000,
  chunks: [...(metadata ? ([[headers * 1000 + 100, ""]] as [number, string][]) : []), ...PARTS.map((p, i): [number, string] => [(word + i * 0.4) * 1000, p])],
});
const schedules = Array.from({ length: RUNS }, () => {
  const kind: Kind = (["healthy", "healthy", "healthy", "no headers", "silent body", "both slow"] as const)[Math.floor(rnd() * 6)];
  const quick = () => between(0.8, 2.2);
  const first =
    kind === "healthy" ? ((w) => talk(w - 0.4, w))(between(1.2, 4)) :
    kind === "no headers" ? talk(150, 151) :
    kind === "silent body" ? talk(between(0.5, 2), between(30, 130)) :
    talk(between(0.5, 2), between(24, 40), false);
  const second = kind === "both slow" ? talk(between(0.5, 2), between(23, 30), false) : ((w) => talk(w - 0.4, w))(quick());
  return { kind, models: { first, second } as Record<string, Script> };
});

const fast = (s: Script): Script => ({ ...s, headersAt: s.headersAt / SPEED, chunks: s.chunks.map(([at, t]) => [at / SPEED, t]) });
const current = new AsyncLocalStorage<Record<string, Script>>();
process.env.GEMINI_API_KEY = "bench";
globalThis.fetch = (async (url: string, init?: RequestInit) =>
  play(fast(current.getStore()![String(url).match(/models\/([^:]+):/)![1]]), init?.signal)) as typeof fetch;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Reads text out of the raw events, noting when the first of it arrived. */
function reader(t0: number) {
  let raw = "";
  const dec = new TextDecoder();
  const out = { word: 0, text: () => [...raw.matchAll(/"text":("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1])).join("") };
  return Object.assign(out, {
    push(v?: Uint8Array) {
      if (v) raw += dec.decode(v, { stream: true });
      if (out.text()) out.word ||= Date.now() - t0;
    },
  });
}

/** Before Dec 21: one model at a time, each with all of its 150 seconds. */
async function waiting() {
  const t0 = Date.now();
  for (const m of ["first", "second"]) {
    const got = reader(t0);
    try {
      const res = await fetch(`https://x/models/${m}:s`, { signal: AbortSignal.timeout(150_000 / SPEED) });
      const r = res.body!.getReader();
      for (let c = await r.read(); !c.done; c = await r.read()) got.push(c.value);
      return { word: got.word, claimed: got.word, text: got.text() };
    } catch {
      /* the next model */
    }
  }
  throw new Error("nobody answered");
}

/** The loop from server/report.ts at c113289, second read on the last try included. */
async function cutting() {
  const t0 = Date.now();
  const LIMIT = 20_000 / SPEED;
  let r!: ReadableStreamDefaultReader<Uint8Array>;
  let first: ReadableStreamReadResult<Uint8Array> | undefined;
  for (let attempt = 0; attempt < 3 && !first; attempt++) {
    const m = attempt === 0 ? "first" : "second";
    const early = new AbortController();
    const t = attempt < 2 ? setTimeout(() => early.abort(), LIMIT) : undefined;
    const res = await fetch(`https://x/models/${m}:s`, { signal: early.signal }).catch(() => null);
    clearTimeout(t);
    if (!res) continue;
    r = res.body!.getReader();
    const got = await Promise.race([r.read(), sleep(LIMIT).then(() => "slow" as const)]);
    if (got === "slow" && attempt < 2) {
      r.cancel().catch(() => {});
      continue;
    }
    first = got === "slow" ? await r.read() : got; // the read that lost the race still takes the next chunk
  }
  const claimed = Date.now() - t0;
  const got = reader(t0);
  for (let c = first!; !c.done; c = await r.read()) got.push(c.value);
  return { word: got.word, claimed, text: got.text() };
}

async function overlapping() {
  const got = await streamReport({ repoUrl: "bench", lang: "en", roast: {}, checks: "" }, async () => {}, { hedgeMs: 6_000 / SPEED, only: ["first", "second"] });
  return { word: got.firstWordMs, claimed: got.firstWordMs, text: got.text };
}

const arms = { wait: waiting, cut: cutting, overlap: overlapping };
const lines = [
  "| Read loop | First word, median | First word, P95 | Worst | Reported too early by, worst | Reports missing text |",
  "| --- | --- | --- | --- | --- | --- |",
];
const s = (ms: number) => `${((ms * SPEED) / 1000).toFixed(1)} s`;
for (const [name, run] of Object.entries(arms)) {
  const got = await Promise.all(schedules.map((x) => current.run(x.models, run)));
  const words = got.map((g) => g.word);
  const broken = got.filter((g) => g.text.trim() !== WHOLE).length;
  lines.push(`| ${name} | ${s(percentile(words, 50))} | ${s(percentile(words, 95))} | ${s(Math.max(...words))} | ${s(Math.max(...got.map((g) => g.word - g.claimed)))} | ${broken} of ${RUNS} |`);
}
const count = (k: Kind) => schedules.filter((x) => x.kind === k).length;
const table = `${lines.join("\n")}\n\n${RUNS} schedules: ${(["healthy", "no headers", "silent body", "both slow"] as const).map((k) => `${count(k)} ${k}`).join(", ")}.`;
console.log(table);
if (process.argv.includes("--write")) writeFileSync("docs/bench-loops.md", `Output of \`npm run bench\`.\n\n${table}\n`);
