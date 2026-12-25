import { test } from "node:test";
import assert from "node:assert/strict";
import { entireReview, evidenceStages, proofStory, runReceipt, featuredRun } from "../src/runEvidence.ts";

const base = { repoUrl: "https://github.com/example/example", status: "done", log: [] as {at: number; msg: string}[] };
const stages = (r: Parameters<typeof evidenceStages>[0]) => Object.fromEntries(evidenceStages(r).map(s => [s.name, s.state]));
test("a done roast does not imply the parallel report and voice completed", () => {
  assert.deepEqual(stages({ ...base, roastText: "A review" }), { Sandbox: "done", Roast: "done", Report: "todo", Voice: "todo", Fix: "skipped" });
});
test("pending report while main action has finished remains in-progress", () => {
  assert.equal(stages({ ...base, report: "partial", reportDone: false }).Report, "now");
});
test("empty completed report and explicit failed voice never show as passed", () => {
  const run = { ...base, reportDone: true, report: "", log: [{ at: 1, msg: "Voice failed, the text roast still stands" }] };
  assert.equal(stages(run).Report, "bad");
  assert.equal(stages(run).Voice, "bad");
});
test("actual artifacts produce evidence even with the earlier log truncated", () => {
  const run = { ...base, roastText: "A review", report: "report", reportDone: true, audioUrl: "https://example.com/audio" };
  assert.deepEqual(stages(run), { Sandbox: "done", Roast: "done", Report: "done", Voice: "done", Fix: "skipped" });
});
test("a diff in a terminal run without Entire change is not shown as submitted", () => {
  const review = entireReview({ ...base, fixDiff: "a diff" });
  assert.equal(review.state, "unknown");
  assert.equal(review.changeRecorded, false);
  assert.match(review.note, /not confirmed/);
});
test("an open change with no result is pending during review and unknown once finished", () => {
  const run = { ...base, trailNumber: 3 };
  assert.equal(entireReview({ ...run, status: "reviewing" }).state, "now");
  assert.equal(entireReview(run).state, "unknown");
});
test("false and absent mergeability remain distinct; genuine mergeability is not merge confirmation", () => {
  assert.equal(entireReview({ ...base, trailNumber: 3 }).mergeability, null);
  assert.equal(entireReview({ ...base, trailNumber: 3, mergeable: false }).mergeability, false);
  const receipt = runReceipt({ ...base, trailNumber: 3, mergeable: true });
  assert.equal(receipt.entire.mergeability, true);
  assert.equal(receipt.entire.mergeConfirmed, null);
  assert.match(receipt.entire.note, /completed merge is not confirmed/);
});
test("mergeability without recorded change is not positive evidence", () => {
  assert.equal(entireReview({ ...base, mergeable: true }).mergeability, null);
});
test("receipt span uses only retained timestamps, exports no raw log or user details", () => {
  const run = { ...base, userId: "do-not-export", log: [{ at: 900, msg: "private log" }, { at: 200, msg: "private log" }], gates: [{ key:"code", type:"review", status:"finished", rationale:"private rationale", findings: 0 }] };
  const receipt = runReceipt(run);
  assert.equal(receipt.timing.recordedSpanMs, 700);
  assert.equal(receipt.timing.recordedEvents, 2);
  const serialized = JSON.stringify(receipt);
  assert.doesNotMatch(serialized, /do-not-export|private log|private rationale/);
  assert.equal(receipt.entire.gates[0].findings, 0);
  assert.equal(runReceipt(base).timing.recordedSpanMs, null);
});

test("the public walkthrough prefers a real completed run with Entire evidence", () => {
  const latest = { id: "latest", status: "done", score: 60 };
  const passed = { id: "passed", status: "done", score: 61, mergeable: true };
  const pending = { id: "pending", status: "reviewing", score: 99, mergeable: true };
  assert.equal(featuredRun([latest, pending, passed]), passed);
  assert.equal(featuredRun([latest, pending]), latest);
  assert.equal(featuredRun([pending]), undefined);
});

test("the walkthrough picks the strongest evidence first", () => {
  const row = (id: string, more = {}) => ({ id, status: "done", score: 50, ...more });
  const merged = row("merged", { mergeable: true }), held = row("held", { testsHeld: true }), proved = row("proved", { proved: true });
  assert.equal(featuredRun([row("plain"), merged, held, proved]), proved);
  assert.equal(featuredRun([row("plain"), merged, held]), held);
});
test("the proof story says only what was recorded", () => {
  const run = (exit: number, passed?: number, failed?: number) => ({ exit, ms: 10, passed, failed });
  const story = (tests?: object, more = {}) => proofStory({ ...base, fixDiff: "d", tests, ...more } as Parameters<typeof proofStory>[0]);
  assert.equal(proofStory(base), null);
  assert.equal(story({ command: "npm test", before: run(0, 3, 0), after: run(0, 3, 0) })?.headline, "The repo's own tests still pass.");
  assert.equal(story({ before: run(0, 3, 0), after: run(0, 3, 0) })?.after?.label, "3 passed");
  assert.equal(story({ before: run(1, 5, 1), after: run(0, 6, 0) })?.headline, "The fix made the failing tests pass.");
  const same = story({ before: run(1, 5, 1), after: run(1, 5, 1) });
  assert.equal(same?.good, false);
  assert.match(same!.headline, /broke nothing new/);
  assert.equal(story({ note: "none" })?.good, false);
  assert.equal(story({ note: "none" }, { check: { runtime: "node", code: "x" } })?.headline, "Broken before. Works now.");
  assert.equal(story({ before: run(0) }, { fixDiff: undefined, refused: ["it broke the repo's own tests"] })?.headline, "No fix was good enough to ship.");
});
test("the receipt carries the test results and refused fixes", () => {
  const t = { exit: 0, ms: 5, passed: 2, failed: 0 };
  const receipt = runReceipt({ ...base, tests: { command: "npm test", before: t, after: t }, refused: ["it changed a link"] });
  assert.equal(receipt.tests?.afterFix?.passed, 2);
  assert.deepEqual(receipt.refusedFixes, ["it changed a link"]);
  assert.equal(runReceipt(base).tests, null);
});
