import type { ReactNode } from "react";
import { Reveal } from "./motion";

export function Flame({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="flame" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#ff3d00" />
          <stop offset="1" stopColor="#ffc14d" />
        </linearGradient>
      </defs>
      <path fill="url(#flame)" d="M16 2c1 5 7 8 7 15a7 7 0 0 1-14 0c0-3 1.5-5 3-6.5.5 2 1.5 3 3 3.5C14 10 15 6 16 2z" />
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

export function ScoreRing({ score, size = 52 }: { score?: number; size?: number }) {
  const s = typeof score === "number" ? Math.max(0, Math.min(100, Math.round(score))) : null;
  const tone = s === null ? "idle" : s >= 75 ? "good" : s >= 45 ? "warn" : "fire";
  return (
    <div className={`ring t-${tone}`} style={{ width: size, height: size, ["--p" as string]: s ?? 0 }}>
      <span>{s ?? "…"}</span>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const label: Record<string, string> = {
    queued: "Queued",
    running: "Cooking",
    reviewing: "In review",
    done: "Served",
    failed: "Burnt",
  };
  return (
    <span className={`pill p-${status}`}>
      {(status === "running" || status === "reviewing" || status === "queued") && <i className="dot" />}
      {label[status] ?? status}
    </span>
  );
}

export function Diff({ text }: { text: string }) {
  const lines = text.split("\n").filter((l) => !/^(diff --git|index |new file mode|--- (?:a\/|\/dev\/null)|\+\+\+ b\/)/.test(l));
  return (
    <pre className="diff" tabIndex={0} aria-label="The change, line by line">
      {lines.map((l, i) => (
        <span key={i} className={l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("@@") ? "hunk" : ""}>
          {l || " "}
          {"\n"}
        </span>
      ))}
    </pre>
  );
}

export function Section({ id, eyebrow, title, children }: { id?: string; eyebrow: string; title: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="block">
      <Reveal as="p" className="eyebrow">{eyebrow}</Reveal>
      <Reveal><h2 className="h2">{title}</h2></Reveal>
      {children}
    </section>
  );
}

export const repoName = (url: string) => url.replace("https://github.com/", "");

export function timeAgo(t: number) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
