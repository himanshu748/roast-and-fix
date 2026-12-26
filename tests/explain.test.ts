import { test } from "node:test";
import assert from "node:assert/strict";
import { tidyExplanation } from "../server/explain.ts";

test("a changed mind drops the fix that never shipped", () => {
  assert.equal(
    tidyExplanation("Add package-lock.json to .gitignore to keep lockfiles out of version control if desired, or add a missing ignore pattern. Wait, index.js uses localeCompare which fails on numbers or non-strings."),
    "index.js uses localeCompare which fails on numbers or non-strings.",
  );
  assert.equal(tidyExplanation("Fix a typo. Wait.\nHandle null in parse()."), "Handle null in parse().");
  assert.equal(tidyExplanation("Handles null in parse(). Hmm."), "Handles null in parse().");
});
test("plain explanations stay as they are, cut to two sentences", () => {
  const plain = "Added a type check to handle non-string inputs. Awaits v1.2 of .eslintcache too.";
  assert.equal(tidyExplanation(plain), plain);
  assert.equal(tidyExplanation("One. Two. Three."), "One. Two.");
  assert.equal(tidyExplanation("Let me look at the file.\nWaits for the callback before closing."), "Waits for the callback before closing.");
  assert.equal(tidyExplanation(undefined), "");
});
