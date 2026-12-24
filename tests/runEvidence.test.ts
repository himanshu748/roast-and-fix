import { test } from "node:test";
import assert from "node:assert/strict";
import { entireReview, evidenceStages, runReceipt, featuredRun } from "../src/runEvidence.ts";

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
