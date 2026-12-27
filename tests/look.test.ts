import assert from "node:assert/strict";
import test from "node:test";
import { diffRows, excerpt, pairRows } from "../src/diff";

const SORT_ASC = `diff --git a/index.js b/index.js
index 1..2 100644
--- a/index.js
+++ b/index.js
@@ -8,5 +8,8 @@
 'use strict';
 
 module.exports = function (a, b) {
+  if (typeof a !== 'string') return a < b ? -1 : 1;
   return a === b ? 0 : a.localeCompare(b);
-};
\\ No newline at end of file
+};
`;

test("a diff becomes rows, and a line that only gained a newline counts as unchanged", () => {
  assert.deepEqual(diffRows(SORT_ASC).map((r) => r.kind), ["hunk", "ctx", "ctx", "ctx", "add", "ctx", "ctx"]);
  assert.equal(diffRows(SORT_ASC).at(-1)!.text, "};");
});

test("a last line that didn't change is not shown as changed in a longer edit", () => {
  const rows = diffRows("@@ -8,5 +8,8 @@\n \n module\n-  return old;\n-};\n\\ No newline at end of file\n+  if (x) {\n+    return old;\n+  }\n+};\n");
  assert.deepEqual(rows.map((r) => r.kind), ["hunk", "ctx", "ctx", "del", "add", "add", "add", "ctx"]);
  assert.equal(excerpt(rows, 9)[0].text, "module");
  assert.deepEqual(pairRows(rows.slice(2)), [
    { old: "module", next: "module", same: true },
    { old: "  return old;", next: "  if (x) {", same: false },
    { old: undefined, next: "    return old;", same: false },
    { old: undefined, next: "  }", same: false },
    { old: "};", next: "};", same: true },
  ]);
});

test("code that starts with dashes or pluses is not taken for a header", () => {
  assert.deepEqual(diffRows("@@ -1 +1 @@\n--- x\n+++y"), [
    { kind: "hunk", text: "@@ -1 +1 @@" },
    { kind: "del", text: "-- x" },
    { kind: "add", text: "++y" },
  ]);
});

test("an excerpt keeps the change in view and never shows more than asked", () => {
  const long = [...Array(20).keys()].map((i) => ({ kind: "ctx" as const, text: String(i) }));
  const rows = [...long, { kind: "add" as const, text: "new" }, ...long];
  const cut = excerpt(rows, 6);
  assert.equal(cut.length, 6);
  assert.ok(cut.some((r) => r.kind === "add"));
  assert.equal(excerpt(diffRows(SORT_ASC), 9).length, 6);
});
