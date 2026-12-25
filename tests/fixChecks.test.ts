import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyFix } from "../server/fixChecks.ts";

test("a space inside a comment is not a fix (seen on feross/is-buffer)", () => {
  assert.match(emptyFix("README.md", "alloc(4)) //true\n", "alloc(4)) // true\n") ?? "", /whitespace/);
});
test("a trailing newline is not a fix (seen on jonschlinkert/kind-of)", () => {
  assert.match(emptyFix(".gitignore", "tmp\npackage-lock.json", "tmp\npackage-lock.json\n") ?? "", /whitespace/);
});
test("an ignore rule the file already covers is not a fix (seen on jonschlinkert/is-odd)", () => {
  assert.match(emptyFix(".gitignore", "# always\n*.DS_Store\n.idea\n", "# always\n.DS_Store\n*.DS_Store\n.idea\n") ?? "", /already ignores/);
  assert.match(emptyFix(".gitignore", "node_modules\n", "node_modules\nnode_modules/\n") ?? "", /already ignores/);
  assert.match(emptyFix(".gitignore", "tmp\n", "# scratch\ntmp\n") ?? "", /already ignores/);
});
test("a rule that adds real coverage still ships", () => {
  assert.equal(emptyFix(".gitignore", "node_modules\n", "node_modules\n.eslintcache\n"), null);
  assert.equal(emptyFix(".gitignore", "build/\n", "build/\nbuild\n"), null);
  assert.equal(emptyFix(".gitignore", "*.log\n", "*.log\n*.tmp\n"), null);
  assert.equal(emptyFix(".gitignore", "docs/*.log\n", "docs/*.log\na.log\n"), null);
});
test("files with a ! rule and removed rules are left to the reviewers", () => {
  assert.equal(emptyFix(".gitignore", "*.env\n!x.env\n", "*.env\n!x.env\nx.env\n"), null);
  assert.equal(emptyFix(".gitignore", "*.log\nsrc\n", "*.log\n"), null);
});
test("a real code or docs change still ships", () => {
  assert.equal(emptyFix("index.js", "return n % 2", "return Math.abs(n % 2)"), null);
  assert.equal(emptyFix("README.md", "Instal it", "Install it"), null);
});
