import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { tmpdir } from "node:os";
import { PREPARE, baseline, broke, canProve, parseCounts, redToGreen, testKind, tryFix, type Box } from "../server/proof.ts";

// The same commands the sandbox runs, against a small git repo on this machine.
const made: string[] = [];
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));
function repo(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "raf-"));
  made.push(dir);
  mkdirSync("/tmp/roast", { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "start");
  const at = (p: string) => (isAbsolute(p) ? p : join(dir, p));
  const box: Box = {
    async sh(cmd, o = {}) {
      const r = spawnSync("bash", ["-c", cmd], { cwd: dir, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...o.env }, encoding: "utf8" });
      return { code: r.status ?? -1, out: `${r.stdout}${r.stderr}`.slice(-(o.max ?? 6000)) };
    },
    read: async (p) => readFileSync(at(p), "utf8"),
    write: async (p, t) => writeFileSync(at(p), t),
  };
  return { dir, box, read: (p: string) => readFileSync(join(dir, p), "utf8") };
}
const OLD = "module.exports = (n) => n % 2 === 1;\n";
const GOOD = "module.exports = (n) => Math.abs(n % 2) === 1;\n";
const pkg = JSON.stringify({ name: "odd", main: "index.js", scripts: { test: "node --test" } });
const odd = () =>
  repo({
    "package.json": pkg,
    "index.js": OLD,
    "odd.test.js": `const {test} = require("node:test"); const a = require("node:assert"); const odd = require("./index.js");\ntest("3", () => a.equal(odd(3), true));\ntest("4", () => a.equal(odd(4), false));\n`,
  });
const fix = (path: string, new_content: string, proof_script?: string) => ({ path, new_content, explanation: "x", proof_script });

test("a real bug fix keeps the tests passing, gives a patch that applies and is shown red then green", async () => {
  const r = odd();
  const { tests } = await baseline(r.box, "npm");
  assert.deepEqual([tests.before?.exit, tests.before?.passed, tests.before?.failed], [0, 2, 0]);
  const got = await tryFix(r.box, fix("index.js", GOOD, `require("node:assert").equal(require(process.cwd())(-3), true);`), { kind: "npm", run: tests.before });
  assert.ok(got.ok);
  assert.equal(got.tests?.passed, 2);
  assert.equal(got.check?.runtime, "node");
  assert.equal(r.read("index.js"), GOOD);
  const clean = odd();
  writeFileSync(join(clean.dir, "fix.patch"), got.diff.endsWith("\n") ? got.diff : got.diff + "\n");
  execFileSync("git", ["apply", "fix.patch"], { cwd: clean.dir });
  assert.equal(clean.read("index.js"), GOOD);
});
test("a fix that breaks the repo's tests is refused and undone", async () => {
  const r = odd();
  const { tests } = await baseline(r.box, "npm");
  const got = await tryFix(r.box, fix("index.js", "module.exports = (n) => n % 2 === 0;\n"), { kind: "npm", run: tests.before });
  assert.ok(!got.ok);
  assert.match(got.why, /broke the repo's own tests/);
  assert.ok(got.detail);
  assert.equal(r.read("index.js"), OLD);
});
test("a script that never failed on the old code, or is broken, proves nothing", async () => {
  const r = odd();
  for (const script of [`require("node:assert").equal(1, 1);`, `throw new Error("no")`]) {
    const got = await tryFix(r.box, fix("index.js", GOOD, script), { kind: null });
    assert.ok(got.ok);
    assert.equal(got.check, undefined);
    assert.equal(r.read("index.js"), GOOD);
    writeFileSync(join(r.dir, "index.js"), OLD);
  }
});
test("a new file gets a diff, and paths outside the repo or into .git are refused", async () => {
  const r = odd();
  const got = await tryFix(r.box, fix(".gitignore", "node_modules\n"), { kind: null });
  assert.ok(got.ok);
  assert.match(got.diff, /new file mode[\s\S]*\+node_modules/);
  assert.equal(execFileSync("git", ["status", "--short"], { cwd: r.dir, encoding: "utf8" }).trim(), "?? .gitignore");
  for (const p of ["../x", "/etc/x", ".git/config", ""]) assert.equal((await tryFix(r.box, fix(p, "x"), { kind: null })).ok, false);
});
test("links, half a file and spaces are still refused", async () => {
  const r = repo({ "README.md": "See https://example.com/a for the long story of this package.\nInstall it.\n" });
  const why = async (t: string) => { const g = await tryFix(r.box, fix("README.md", t), { kind: null }); return g.ok ? "" : g.why; };
  assert.match(await why("See https://example.com/b for the long story of this package.\nInstall it.\n"), /link/);
  assert.match(await why("Install.\n"), /delete most/);
  assert.match(await why("See https://example.com/a for the long story of this package.\n\nInstall it.\n"), /whitespace/);
});
test("the setup script names the runner the repo really has", async () => {
  const kind = async (files: Record<string, string>) => testKind((await repo(files).box.sh(PREPARE)).out);
  assert.equal(await kind({ "package.json": pkg }), "npm");
  assert.equal(await kind({ "package.json": JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }), null);
  assert.equal(await kind({ "README.md": "hi" }), null);
});
test("totals are read from each runner's summary", () => {
  const is = (text: string, passed?: number, failed?: number) => assert.deepEqual([parseCounts(text).passed, parseCounts(text).failed], [passed, failed], text);
  is("  3 passing (3ms)\n", 3, 0);
  is("  34 passing (9ms)\n  2 failing\n", 34, 2);
  is("Tests:       1 failed, 1 skipped, 5 passed, 7 total\n", 5, 1);
  is(" Test Files  1 passed (1)\n      Tests  2 failed | 6 passed (8)\n", 6, 2);
  is("# tests 9\n# pass 9\n# fail 0\n", 9, 0);
  is("ℹ pass 4\nℹ fail 1\n", 4, 1);
  is("  12 tests passed\n", 12, 0);
  is("===== 1 failed, 5 passed in 0.12s =====\n", 5, 1);
  is("7 passed in 0.02s\n", 7, 0);
  is("lint ok\n", undefined, undefined);
});
test("worse means worse: tests that already failed don't block a fix that adds no failures", () => {
  const run = (exit: number, passed?: number, failed?: number) => ({ exit, ms: 1, passed, failed });
  assert.equal(broke(run(0), run(0)), false);
  assert.equal(broke(run(0), run(1)), true);
  assert.equal(broke(run(0), run(124)), true);
  assert.equal(broke(run(1, 5, 1), run(1, 5, 1)), false);
  assert.equal(broke(run(1, 5, 1), run(1, 4, 2)), true);
  assert.equal(broke(run(1, 5, 1), run(1)), true);
  assert.equal(broke(run(1, 5, 1), run(0, 6, 0)), false);
  assert.equal(broke(run(1), run(1)), false);
});

test("a check that is turned down says why, and the fixed file is left in place", async () => {
  const r = odd();
  const change = { path: "index.js", old: OLD, next: GOOD };
  const why = async (code: string) => (await redToGreen(r.box, change, code)).why ?? "";
  assert.match(await why(`require("node:assert").ok(true)`), /passes on the old code too/);
  assert.match(await why(`throw new Error("typo here")`), /fails on the fixed code too:[\s\S]*typo here/);
  assert.match(await why(`require("fs").readFileSync("index.js")`), /reads the file's text/);
  assert.match(await why(""), /empty/);
  assert.equal(r.read("index.js"), GOOD);
  const good = await redToGreen(r.box, change, `require("node:assert").equal(require(process.cwd() + "/index.js")(-3), true)`);
  assert.equal(good.check?.runtime, "node");
  assert.equal(canProve({ path: "README.md", old: "a", next: "b" }), false);
  assert.equal(canProve({ path: "a.js", old: null, next: "b" }), false);
});
test("Python code is checked the same way", async () => {
  const r = repo({ "odd.py": "def odd(n):\n    return n == 1\n" });
  const change = { path: "odd.py", old: "def odd(n):\n    return n == 1\n", next: "def odd(n):\n    return n % 2 == 1\n" };
  assert.equal((await redToGreen(r.box, change, "from odd import odd\nassert odd(3)")).check?.runtime, "python");
});
