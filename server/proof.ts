import { emptyFix } from "./fixChecks";

/** The part of the sandbox this file needs, so the tests can run it against a plain folder. */
export type Box = {
  sh(cmd: string, opts?: { cwd?: string; env?: Record<string, string>; timeout?: number; max?: number }): Promise<{ code: number; out: string }>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
};

export type TestKind = "npm" | "pytest" | "go";
export type TestRun = { exit: number; ms: number; passed?: number; failed?: number };
export type Tests = { command?: string; before?: TestRun; after?: TestRun; note?: string };
export type Check = { runtime: "node" | "python"; code: string };
export type Fix = { path: string; explanation: string; new_content: string; proof_script?: string };
/** The file the fix rewrites. old is null when the fix adds the file. */
export type Change = { path: string; old: string | null; next: string };
export type Tried =
  | { ok: true; change: Change; diff: string; tests?: TestRun; check?: Check }
  | { ok: false; why: string; detail?: string };

const TMP = "/tmp/roast";
const COMMAND: Record<TestKind, string> = {
  npm: "npm test",
  pytest: "python3 -m pytest -q",
  go: "go test ./...",
};
const LIMIT = 60; // seconds one run of the repo's tests may take
const MAX_DIFF = 40_000;
export const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const NODE = "22.14.0";
const NPM = "10.9.9";
/**
 * The default sandbox image doesn't promise Node, and without it every JavaScript repo just says
 * "npm failed". The npm registry is reachable from every sandbox and carries both Node and npm.
 */
const NODE_SETUP = `have() { command -v "$1" >/dev/null 2>&1; }
get() { if have curl; then curl -fsSL "$1" -o "$2"; elif have wget; then wget -q "$1" -O "$2"; else python3 -c 'import sys,urllib.request as u; u.urlretrieve(sys.argv[1], sys.argv[2])' "$1" "$2"; fi; }
if [ -f package.json ] && ! { have node && have npm && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 18 ]; }; then
  case "$(uname -m)" in aarch64|arm64) a=arm64;; *) a=x64;; esac
  r=https://registry.npmjs.org; mkdir -p /tmp/node/bin /tmp/node/npm /tmp/node/dl
  get "$r/node-linux-$a/-/node-linux-$a-${NODE}.tgz" /tmp/node/dl/node.tgz && tar -xzf /tmp/node/dl/node.tgz -C /tmp/node/dl && cp /tmp/node/dl/*/bin/node /tmp/node/bin/node
  get "$r/npm/-/npm-${NPM}.tgz" /tmp/node/dl/npm.tgz && tar -xzf /tmp/node/dl/npm.tgz -C /tmp/node/npm --strip-components=1
  for b in npm npx; do printf '#!/bin/sh\\nexec /tmp/node/bin/node /tmp/node/npm/bin/%s-cli.js "$@"\\n' "$b" > "/tmp/node/bin/$b"; done
  chmod +x /tmp/node/bin/*; rm -rf /tmp/node/dl
  node -v >/dev/null 2>&1 && echo "added node ${NODE}" || echo "could not add node"
fi`;

/** Languages, dependencies and TODO count, plus a last line naming the test runner the repo has. */
export const PREPARE = `set +e
echo "== languages"; git ls-files | sed -n 's/.*\\.//p' | sort | uniq -c | sort -rn | head -8
${NODE_SETUP}
kind=none
if [ -f package.json ]; then
  echo "== npm"; timeout 150 npm install --ignore-scripts --no-audit --no-fund >/tmp/i.log 2>&1; code=$?; echo "install exit $code"; [ $code -ne 0 ] && tail -5 /tmp/i.log
  node -e 'const t=(require("./package.json").scripts||{}).test; process.exit(t && !/no test specified/.test(t) ? 0 : 1)' 2>/dev/null && kind=npm
elif [ -f requirements.txt ] || [ -f pyproject.toml ] || [ -f setup.py ]; then
  echo "== python"; timeout 60 python3 -m pyflakes . 2>&1 | head -25
  if git ls-files | grep -qE '(^|/)(test_[^/]*|[^/]*_test)\\.py$'; then
    pip() { python3 -m pip install -q --disable-pip-version-check "$@" >>/tmp/i.log 2>&1 || python3 -m pip install -q --break-system-packages "$@" >>/tmp/i.log 2>&1; }
    pip pytest
    [ -f requirements.txt ] && pip -r requirements.txt
    { [ -f pyproject.toml ] || [ -f setup.py ]; } && pip -e .
    python3 -m pytest --version >/dev/null 2>&1 && kind=pytest
  fi
elif [ -f go.mod ] && command -v go >/dev/null 2>&1; then kind=go
fi
echo "== todo count"; git grep -I -c -E 'TODO|FIXME|HACK' | head -10
echo "@@tests $kind"`;

export function testKind(out: string): TestKind | null {
  const k = out.match(/^@@tests (\w+)$/m)?.[1];
  return k === "npm" || k === "pytest" || k === "go" ? k : null;
}

const last = (text: string, re: RegExp) => {
  const all = [...text.matchAll(re)];
  return all.length ? Number(all[all.length - 1][1]) : undefined;
};

/** Reads the totals out of the summary lines of mocha, jest, vitest, node:test, TAP, ava and pytest. */
export function parseCounts(output: string): { passed?: number; failed?: number } {
  // eslint-disable-next-line no-control-regex
  const text = output.replace(/\u001b\[[0-9;]*m/g, "");
  const line = (re: RegExp) => [...text.matchAll(re)].pop()?.[0];
  // jest "Tests: 1 failed, 5 passed, 6 total", vitest "Tests  1 failed | 5 passed (6)", pytest "1 failed, 5 passed in 0.1s"
  const summary = line(/^\s*Tests:?\s+.*\b(?:passed|failed)\b.*$/gm) ?? line(/^=*\s*\d+ (?:passed|failed)\b.* in [\d.]+s.*$/gm);
  if (summary) {
    const passed = last(summary, /(\d+) passed/g);
    const failed = last(summary, /(\d+) failed/g);
    return { passed: passed ?? 0, failed: failed ?? 0 };
  }
  const passed = last(text, /^\s*(\d+) passing\b/gm) ?? last(text, /^(?:#|ℹ) pass (\d+)$/gm) ?? last(text, /^\s*(\d+) tests? passed$/gm);
  const failed = last(text, /^\s*(\d+) failing\b/gm) ?? last(text, /^(?:#|ℹ) fail (\d+)$/gm) ?? last(text, /^\s*(\d+) tests? failed$/gm);
  if (passed === undefined && failed === undefined) return {};
  return { passed: passed ?? 0, failed: failed ?? 0 };
}

/** One run of the repo's own tests. The exit code decides; the counts are for people. */
export async function runTests(box: Box, kind: TestKind): Promise<{ run: TestRun; out: string }> {
  const started = Date.now();
  const r = await box.sh(
    `export CI=1 NO_COLOR=1; timeout -k 5 ${LIMIT} ${COMMAND[kind]} >/tmp/t.log 2>&1 </dev/null; echo "@@run $?"; tail -c 9000 /tmp/t.log`,
    { timeout: LIMIT + 20, max: 12_000 },
  );
  const ms = Date.now() - started;
  const m = r.out.match(/^@@run (\d+)$/m);
  const out = m ? r.out.slice((m.index ?? 0) + m[0].length).trim() : r.out;
  if (!m) return { run: { exit: r.code || 1, ms }, out };
  return { run: { exit: Number(m[1]), ms, ...parseCounts(out) }, out };
}

export const timedOut = (r: TestRun) => r.exit === 124 || r.exit === 137;

/** Did the fix make the repo's own tests worse? */
export function broke(before: TestRun, after: TestRun): boolean {
  if (before.exit === 0) return after.exit !== 0;
  if (after.exit === 0) return false;
  if (before.failed !== undefined && after.failed !== undefined && after.failed > before.failed) return true;
  return Boolean(before.passed) && (after.passed ?? 0) < before.passed!;
}

export const commandOf = (kind: TestKind) => COMMAND[kind];

/** Run the tests once before the agent touches anything. */
export async function baseline(box: Box, kind: TestKind | null): Promise<{ tests: Tests; out: string }> {
  if (!kind) return { tests: { note: "This repo has no tests the sandbox could run." }, out: "no tests found" };
  const { run, out } = await runTests(box, kind);
  const tests: Tests = { command: COMMAND[kind], before: run };
  // pytest 2 and up means it stopped before running anything, usually over a missing test dependency.
  if (kind === "pytest" && run.exit >= 2 && !timedOut(run)) {
    return { tests: { note: "The tests need more setup than the sandbox has, so they couldn't run." }, out };
  }
  if (timedOut(run)) tests.note = `The tests didn't finish in ${LIMIT} seconds, so they weren't run again after the fix.`;
  return { tests, out };
}

/**
 * Applies the agent's fix in the sandbox and decides whether it may ship. A fix is refused, and undone,
 * when it changes nothing useful, rewrites links, drops most of a file or makes the repo's tests worse.
 */
export async function tryFix(box: Box, fix: Fix, before: { kind: TestKind | null; run?: TestRun }): Promise<Tried> {
  const path = String(fix.path ?? "").trim().replace(/^\.\//, "");
  const next = String(fix.new_content ?? "");
  if (!path || path.startsWith("/") || path.split("/").some((p) => p === ".." || p === ".git") || /[\n\0]/.test(path)) {
    return { ok: false, why: "the path isn't a file in the repo" };
  }
  let old: string | null = null;
  try {
    old = await box.read(path);
  } catch {
    // A new file, for example a missing .gitignore.
  }
  if (old === null) {
    if (next.length > 20_000) return { ok: false, why: "the new file is too big" };
    if (!next.trim()) return { ok: false, why: "the new file is empty" };
  } else {
    // The agent only ever sees files cut at 12k characters, so a rewrite of a bigger one would lose the rest.
    if (old.length > 12_000) return { ok: false, why: `${path} is too big to rewrite safely` };
    const empty = emptyFix(path, old, next);
    if (empty) return { ok: false, why: empty };
    if (next.trim().length < old.trim().length * 0.6) return { ok: false, why: `the rewrite would delete most of ${path}` };
    // A link that changes is almost always the agent guessing; a working URL is worth more than a "fix".
    const urls = (t: string) => new Set(t.match(/https?:\/\/[^\s)>\]"'`]+/g) ?? []);
    const was = urls(old);
    if ([...urls(next)].some((u) => !was.has(u))) return { ok: false, why: "it changed a link" };
  }

  const p = quote(path);
  const undo = async () => {
    if (old === null) await box.sh(`rm -f -- ${p}`);
    else await box.write(path, old);
  };
  await box.write(path, next);
  // Plain git diff skips files git doesn't know yet, so a missing .gitignore looked like "changed nothing".
  const diff = (await box.sh(`git add -N -f -- ${p} 2>/dev/null; git diff --no-color --no-ext-diff -- ${p} 2>/dev/null; git reset -q -- ${p} >/dev/null 2>&1`, { max: MAX_DIFF + 1 })).out;
  if (!diff.trim() || diff.length > MAX_DIFF) {
    await undo();
    return { ok: false, why: diff.trim() ? "the change is too big to review" : "it changed nothing" };
  }

  let tests: TestRun | undefined;
  if (before.kind && before.run && !timedOut(before.run)) {
    const { run, out } = await runTests(box, before.kind);
    if (broke(before.run, run)) {
      await undo();
      return { ok: false, why: "it broke the repo's own tests", detail: out.slice(-1500) };
    }
    tests = run;
  }

  const proof = fix.proof_script ? await redToGreen(box, { path, old, next }, fix.proof_script) : undefined;
  await box.write(path, next); // a test run or a script may have touched the file
  return { ok: true, change: { path, old, next }, diff, tests, check: proof?.check };
}

/** Only code can be run before and after. Docs, config and new files have no old behavior to compare. */
export const canProve = ({ path, old }: Change) => old !== null && /\.(?:[cm]?[jt]s|[jt]sx|py)$/.test(path);

/**
 * Runs a small script the agent wrote on the fixed code and then on the old code. It only counts when it
 * passes and then fails. Anything else comes back with the reason, so the agent can write a better one.
 */
export async function redToGreen(box: Box, change: Change, script: string): Promise<{ check: Check; why?: undefined } | { check?: undefined; why: string }> {
  const { path, old, next } = change;
  const code = script.replace(/^\s*```\w*\n?|\n?```\s*$/g, "").trim();
  if (!canProve(change) || old === null) return { why: "only a code fix can be checked this way" };
  if (!code || code.length > 3000) return { why: "the script is empty or too long" };
  if (/\breadFile(?:Sync)?\b|\bopen\(/.test(code)) return { why: "it reads the file's text instead of running the code" };
  const runtime = path.endsWith(".py") ? "python" : "node";
  const file = `${TMP}/check.${runtime === "python" ? "py" : "cjs"}`;
  const go = () =>
    box.sh(`PYTHONPATH=. PYTHONDONTWRITEBYTECODE=1 timeout -k 2 20 ${runtime === "python" ? "python3" : "node"} ${file} 2>&1 </dev/null`, { timeout: 30, max: 1500 });
  await box.write(file, code);
  await box.write(path, next);
  const green = await go();
  if (green.code !== 0) return { why: `it fails on the fixed code too:\n${green.out}` };
  await box.write(path, old);
  const red = await go();
  await box.write(path, next);
  if (red.code === 0) return { why: "it passes on the old code too, so it doesn't show what was broken" };
  if (red.code === 124 || red.code === 137) return { why: "it never finishes on the old code" };
  return { check: { runtime, code } };
}
