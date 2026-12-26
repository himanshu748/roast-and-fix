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
  for (let i = 0; i < rows.length; i++) {
    const [a, b] = [rows[i], rows[i + 1]];
    if (a.kind === "del" && b?.kind === "add" && a.text === b.text) {
      out.push({ kind: "ctx", text: a.text });
      i++;
    } else out.push(a);
  }
  return out;
}

/** The rows worth showing in a small space: the first change with a little of the code around it. */
export function excerpt(rows: Row[], max: number): Row[] {
  const code = rows.filter((r) => r.kind !== "hunk");
  const first = code.findIndex((r) => r.kind !== "ctx");
  if (first < 0) return code.slice(0, max);
  const from = Math.max(0, Math.min(first - 2, code.length - max));
  return code.slice(from, from + max);
}
