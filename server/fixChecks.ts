/** Pure checks on a rewrite the agent proposes. No sandbox here, so they can be tested on their own. */

const rules = (text: string) =>
  text.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

/** True when an ignore rule already in the file catches everything the new rule would. */
function covers(existing: string, added: string) {
  const dirOnly = existing.endsWith("/");
  if (dirOnly && !added.endsWith("/")) return false;
  const have = existing.replace(/\/$/, "");
  const want = added.replace(/\/$/, "");
  if (have === want) return true;
  // Only judge plain names against simple patterns. Paths, ranges and new wildcards get the benefit of the doubt.
  if (/[/[\\]/.test(have) || /[/*?[\\]/.test(want)) return false;
  const pattern = have.replace(/[.+^${}()|]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${pattern}$`).test(want);
}

/** Why this rewrite isn't worth shipping, or null when it changes something real. */
export function emptyFix(path: string, before: string, next: string): string | null {
  // Ignore every space, so "//true" -> "// true" counts as whitespace too.
  const bare = (t: string) => t.replace(/\s+/g, "");
  if (bare(before) === bare(next)) return "it only changed whitespace";

  if (/(^|\/)\.gitignore$/.test(path)) {
    const had = rules(before);
    const has = rules(next);
    // With a "!" rule the order matters, so leave those files alone.
    if ([...had, ...has].some((r) => r.startsWith("!"))) return null;
    const added = has.filter((r) => !had.includes(r));
    const removed = had.filter((r) => !has.includes(r));
    if (!removed.length && added.every((a) => had.some((h) => covers(h, a)))) return "the file already ignores that";
  }
  return null;
}
