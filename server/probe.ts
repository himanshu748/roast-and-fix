import { roastRepo } from "./agent";
import type { RoastSandbox } from "./sandbox";
import { HEDGE_MS, streamReport } from "./report";

/**
 * The live experiment behind the numbers page: the same input, the same models and the same prompt,
 * once the old way and once the new way, one right after the other. Every probe is traced in Sentry
 * with roast.bench.arm set, so each point on the page has a trace behind it.
 */
/** Slow days on the first one are what the experiment is about. The second is what the app falls back to. */
const MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest"];

export type Arm = "before" | "now";
export type Probe = { model: string; ms: number; firstWordMs?: number; asked?: number; whole?: boolean; restarts?: number; turns?: number; repeats?: number; input: number; output: number; traceId?: string };

const REPORT = {
  repoUrl: "https://github.com/jonschlinkert/sort-asc",
  lang: "en" as const,
  roast: {
    verdict: "Modularity Overkill That Crashes On Numbers",
    score: 45,
    roast_english:
      "Imagine writing an entire npm package just to call localeCompare on strings. The library has twelve keywords, full CI pipelines and a dedication badge, yet it crashes instantly if you dare pass a number.",
    issues: [
      { title: "Fails on non-string elements", severity: "high", file: "index.js" },
      { title: "Peak micro-package", severity: "low", file: "package.json" },
    ],
    fix: { path: "index.js", explanation: "Compares numbers as numbers, so sorting a list of numbers no longer throws." },
  },
  checks: "added 1 package\n== tests before any change: npm test, exit 0\n1 passing\n== tests after the fix: exit 0",
};

/** before: wait on the first model for as long as it takes. now: ask a second one after 6 silent seconds. */
export async function probeReport(arm: Arm): Promise<Probe> {
  const r = await streamReport(REPORT, async () => {}, { hedgeMs: arm === "before" ? Infinity : HEDGE_MS, only: MODELS, arm });
  return { model: r.model, ms: r.totalMs, firstWordMs: r.firstWordMs, asked: r.asked, whole: r.complete, restarts: r.restarts, input: r.usage.input, output: r.usage.output, traceId: r.traceId };
}

/** A small shop cart with a real bug, small enough to read and with more files than the agent is shown. */
const FILES: Record<string, string> = {
  "README.md": "# tiny-cart\n\nAdds up a shopping cart.\n\n```js\nconst { total } = require('tiny-cart')\ntotal([{ price: 5, qty: 2 }]) // 10\n```\n",
  "package.json": '{\n  "name": "tiny-cart",\n  "version": "1.2.0",\n  "main": "index.js",\n  "scripts": { "test": "node test.js" }\n}\n',
  "index.js":
    "const { discount } = require('./lib/discount')\nconst { format } = require('./lib/format')\n\nfunction total(items, code) {\n  const sum = items.reduce((n, i) => n + i.price * i.qty)\n  return discount(sum, code)\n}\n\nmodule.exports = { total, format }\n",
  "lib/discount.js": "const CODES = { SAVE10: 0.1, HALF: 0.5 }\n\nexports.discount = (sum, code) => sum - sum * CODES[code] || sum\n",
  "lib/format.js": "exports.format = (n) => '$' + Math.round(n * 100) / 100\n",
  "test.js": "const assert = require('assert')\nconst { format } = require('.')\nassert.equal(format(5), '$5')\nconsole.log('1 passed')\n",
  "LICENSE": "MIT\n",
};
const SHOWN = ["README.md", "package.json", "index.js"];
const CONTEXT = `== files\n${Object.keys(FILES).join("\n")}\n${SHOWN.map((f) => `== ${f}\n${FILES[f]}`).join("\n")}`;

/** Answers the read-only tools from memory, so a probe needs no sandbox. */
const box = {
  async read(path: string) {
    const text = FILES[path.replace(/^\.\//, "")];
    if (text === undefined) throw new Error("no such file");
    return text;
  },
  async sh(cmd: string) {
    if (cmd.startsWith("git ls-files")) return { code: 0, out: Object.keys(FILES).join("\n") };
    const pattern = cmd.match(/-e '([^']*)'/)?.[1] ?? "";
    const hits = Object.entries(FILES).flatMap(([f, text]) =>
      text.split("\n").flatMap((line, i) => (pattern && line.includes(pattern) ? [`${f}:${i + 1}:${line}`] : [])),
    );
    return { code: 0, out: hits.join("\n") };
  },
} as unknown as RoastSandbox;

/** before: every tool on every turn, one file at a time, with a short note for a repeat. now: only what the agent hasn't got, read together. */
export async function probeAgent(arm: Arm): Promise<Probe> {
  const started = Date.now();
  const r = await roastRepo(box, "https://github.com/example/tiny-cart", "== tests before any change: npm test, exit 0\n1 passed", CONTEXT, "en", undefined, undefined, {
    only: [MODELS[1]], // one model for both, so the turns are what differs
    offerAll: arm === "before",
    arm,
  });
  return { model: r.model, ms: Date.now() - started, turns: r.turns, repeats: r.repeats, input: r.usage.input, output: r.usage.output, traceId: r.traceId };
}
