import { test } from "node:test";
import assert from "node:assert/strict";
import { failed, split } from "../server/experiment";

const pair = (version: number | undefined, round: number) => (["before", "now"] as const).map((arm) => ({ arm, version, round }));

test("rounds after Flash ran out of quota are counted apart, and numbered through both runs", () => {
  const { flash, without } = split([...pair(undefined, 1), ...pair(1, 2), ...[5, 6, 7].flatMap((n) => pair(2, n))]);
  assert.deepEqual(flash.filter((r) => r.arm === "now").map((r) => [r.version ?? 1, r.round]), [[1, 1], [1, 2], [2, 3]]);
  assert.deepEqual(without.filter((r) => r.arm === "now").map((r) => r.round), [4, 5]);
});

test("a round with one side missing is left out", () => {
  const { flash } = split([...pair(2, 1), { arm: "before" as const, version: 2, round: 2 }]);
  assert.equal(flash.length, 2);
});

test("half a report is a failure, however quickly it began", () => {
  const row = { arm: "now" as const, round: 1 };
  assert.equal(failed(row), false);
  assert.equal(failed({ ...row, whole: false }), true);
  assert.equal(failed({ ...row, error: "503" }), true);
  assert.equal(failed({ ...row, traceId: "e18e76d1aaaa" }), true);
});
