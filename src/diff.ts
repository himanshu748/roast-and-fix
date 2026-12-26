export type Row = { kind: "ctx" | "add" | "del" | "hunk"; text: string };

const HEADER = /^(diff --git|index |new file mode|deleted file mode|similarity |rename |--- (?:a\/|\/dev\/null)|\+\+\+ (?:b\/|\/dev\/null))/;

/**
 * A git diff as rows to draw. A line that git lists as removed and added again only because
 * the file's last newline changed is shown as the unchanged line it is.
 */
export function diffRows(diff: string): Row[] {
  const rows: Row[] = [];
  for (const line of diff.replace(/\n+$/, "").split("\n")) {
    if (HEADER.test(line) || line.startsWith("\\ No newline")) continue;
    if (line.startsWith("@@")) rows.push({ kind: "hunk", text: line });
    else if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1) });
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1) });
    else rows.push({ kind: "ctx", text: line.replace(/^ /, "") });
  }
  const out: Row[] = [];
  for (let i = 0; i < rows.length; ) {
    let d = i;
    while (rows[d]?.kind === "del") d++;
    let a = d;
    while (rows[a]?.kind === "add") a++;
    if (d === i || a === d) {
      out.push(rows[i++]);
      continue;
    }
    // Only the ends can match: git already pulls out equal lines, apart from a last line whose newline changed.
    const [dels, adds] = [rows.slice(i, d), rows.slice(d, a)];
    const tail: Row[] = [];
    while (dels.length && adds.length && dels.at(-1)!.text === adds.at(-1)!.text) {
      tail.unshift({ kind: "ctx", text: dels.pop()!.text });
      adds.pop();
    }
    out.push(...dels, ...adds, ...tail);
    i = a;
  }
  return out;
}

/** The rows worth showing in a small space: the first change with a little of the code around it. */
export function excerpt(rows: Row[], max: number): Row[] {
  const code = rows.filter((r) => r.kind !== "hunk");
  const first = code.findIndex((r) => r.kind !== "ctx");
  if (first < 0) return code.slice(0, max);
  let from = Math.max(0, Math.min(first - 2, code.length - max));
  while (code[from].kind === "ctx" && !code[from].text.trim()) from++;
  return code.slice(from, from + max);
}

export type Pair = { old?: string; next?: string; same: boolean };

/** Rows side by side: a removed line shares its place with the line that took over from it. */
export function pairRows(rows: Row[]): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind === "ctx" || rows[i].kind === "hunk") {
      out.push({ old: rows[i].text, next: rows[i].text, same: true });
      i++;
      continue;
    }
    const block: Row[] = [];
    while (rows[i]?.kind === "del" || rows[i]?.kind === "add") block.push(rows[i++]);
    const dels = block.filter((r) => r.kind === "del");
    const adds = block.filter((r) => r.kind === "add");
    for (let n = 0; n < Math.max(dels.length, adds.length); n++) out.push({ old: dels[n]?.text, next: adds[n]?.text, same: false });
  }
  return out;
}
