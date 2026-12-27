import { useEffect, useMemo, useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { Renderer } from "@openuidev/react-lang";
import { api } from "../convex/_generated/api";
import { tidyExplanation } from "../server/explain";
import type { Id } from "../convex/_generated/dataModel";
import type { Preview } from "./App";
import { Burn } from "./Burn";
import { diffRows } from "./diff";
import { useLiveQuery } from "./live";
import { Reveal } from "./motion";
import { roastLibrary, withCode } from "./openui/library";
import { ProofPanel } from "./ProofPanel";
import { evidenceStages, entireReview, proofStory, runReceipt } from "./runEvidence";
import { RunReceiptPanel } from "./RunReceiptPanel";
import { Diff, Flame, ScoreRing, StatusPill, repoName, timeAgo } from "./ui";

/** Runs from before Dec 27 also read the roast out loud. That step is gone, so its log lines are too. */
const OLD_VOICE = /^(Recording the roast|Voice failed)/;

export default function RoastView({ id, preview, onBack }: { id: Id<"roasts">; preview?: Preview; onBack: () => void }) {
  const full = useLiveQuery(api.roasts.get, { id });
  // The home page already knows the score and the verdict, so the header never waits for the rest.
  const head = full ?? preview;
  // Name the tab after the roast, so a shared or bookmarked page says what it is.
  useEffect(() => {
    if (!head) return;
    const prev = document.title;
    document.title = `${repoName(head.repoUrl)}${typeof head.score === "number" ? ` · ${head.score}/100` : ""} · Roast and Fix`;
    return () => void (document.title = prev);
  }, [head?.repoUrl, head?.score]);
  if (full === null)
    return (
      <main className="view">
        <p className="empty">That roast doesn't exist. <button className="link" onClick={onBack}>Back to the grill</button></p>
      </main>
    );
  if (!head) return <main className="view"><div className="skel big" /></main>;
  const tokens = full?.tokens;

  return (
    <main className="view">
      <button className="back" onClick={onBack}><span aria-hidden="true">←</span> All roasts</button>
      <header className="vhead">
        <ScoreRing score={head.score} size={104} />
        <div className="vtitle">
          <a className="vrepo" href={head.repoUrl} target="_blank" rel="noreferrer"><span data-part="repo">{repoName(head.repoUrl)}</span></a>
          <h1 className="h3"><span data-part="verdict">{head.verdict ?? (head.status === "failed" ? "This one burnt" : "On the grill right now")}</span></h1>
          <div className="vmeta">
            <StatusPill status={head.status} />
            <span>{head.lang === "hi" ? "हिन्दी" : "English"}</span>
            <span>{timeAgo(head._creationTime)}</span>
            {tokens && <span>{(tokens.input + tokens.output).toLocaleString()} tokens</span>}
          </div>
        </div>
        <CopyLink />
      </header>
      {full ? <Run r={full} /> : <div className="skel big" />}
    </main>
  );
}

function Run({ r }: { r: NonNullable<FunctionReturnType<typeof api.roasts.get>> }) {
  const live = r.status === "queued" || r.status === "running" || r.status === "reviewing";
  const stages = evidenceStages(r);
  const review = entireReview(r);
  const receipt = runReceipt(r);
  const story = proofStory(r);
  const hindi = r.lang === "hi" && Boolean(r.roastHindi);
  const rows = useMemo(() => (r.fixDiff ? diffRows(r.fixDiff) : []), [r.fixDiff]);
  const code = useMemo(() => rows.filter((x) => x.kind !== "hunk"), [rows]);
  // Older runs kept only the first 200 lines of a diff, and half a patch doesn't apply.
  const patch = r.fixDiff?.startsWith("diff --git") && (r.tests || r.fixDiff.split("\n").length < 199) ? r.fixDiff : null;
  const downloadReceipt = () => save("roast-and-fix-receipt.json", JSON.stringify(receipt, null, 2) + "\n", "application/json");

  return (
    <div className="run-body">
      <ol className="pipe" aria-label="Pipeline progress">
        {stages.map(({ name, state, note }) => (
          <li key={name} className={state} aria-label={name + ": " + note} title={note}>
            <i aria-hidden="true" />
            {name}
          </li>
        ))}
      </ol>
      {r.error && <p className="err box">{r.error}</p>}
      {live && <Cooking log={r.log} />}
      {r.roastText && (
        <section className="roast-quote" aria-label="The roast">
          <blockquote lang={hindi ? "hi" : undefined}>{(hindi ? r.roastHindi! : r.roastText).replace(/`/g, "")}</blockquote>
        </section>
      )}
      {hindi && (
        <details className="fold">
          <summary>Read it in English</summary>
          <p>{r.roastText}</p>
        </details>
      )}

      {(!live || r.report || rows.length > 0) && <div className="vgrid">
        <div className="vmain">
          {r.report && (
            <Reveal as="section" className={r.roastText ? "report-wrap in-run" : "report-wrap"}>
              <h2 className="act">What it found</h2>
              <div lang={r.lang === "hi" ? "hi" : undefined}>
                <Renderer library={roastLibrary} response={r.report} isStreaming={!r.reportDone} />
              </div>
            </Reveal>
          )}

          {rows.length > 0 && (
            <Reveal as="section" className="panel fix-panel">
              <h2 className="act">The fix <code>{r.fixPath}</code></h2>
              {r.fixExplanation && <p className="muted">{withCode(tidyExplanation(r.fixExplanation))}</p>}
              {code.length <= 40 ? (
                <>
                  <Burn rows={code} />
                  <details className="fold">
                    <summary>See it line by line</summary>
                    <Diff rows={rows} />
                  </details>
                </>
              ) : (
                <Diff rows={rows} />
              )}
              {patch && (
                <div className="take">
                  <button type="button" className="btn fire sm" onClick={() => save("roast-fix.patch", patch.endsWith("\n") ? patch : patch + "\n", "text/x-patch")}>
                    Download the fix
                  </button>
                  <p className="muted">Then run <code>git apply roast-fix.patch</code> in your copy of the repo.</p>
                </div>
              )}
            </Reveal>
          )}

          {story && <Reveal><ProofPanel story={story} check={r.check} /></Reveal>}
        </div>

        <aside className="vside">
          <section className="panel">
            <h3>Entire review</h3>
            {review.changeRecorded ? (
              <>
                <p className={`gate-head ${review.state === "done" ? "ok" : ""}`}>{review.note}</p>
                <ul className="gates">
                  {(r.gates ?? []).map((g) => (
                    <li key={g.key}>
                      <b>{g.key.replace(/_/g, " ")}</b>
                      <span className={`g g-${g.outcome ?? g.status}`}>{g.outcome ?? g.status}</span>
                      {typeof g.findings === "number" && <em>{g.findings === 1 ? "1 finding" : `${g.findings} findings`}</em>}
                    </li>
                  ))}
                </ul>
                {r.trailUrl && <a className="btn ghost sm" href={r.trailUrl} target="_blank" rel="noreferrer">Open on Entire (login needed)</a>}
              </>
            ) : (
              <p className="muted">{review.note}</p>
            )}
          </section>
          <RunReceiptPanel receipt={receipt} onDownload={downloadReceipt} />
          <details className="panel log">
            <summary>Pipeline log</summary>
            <ul>
              {r.log.filter((l) => !OLD_VOICE.test(l.msg)).map((l, n) => (
                <li key={n}><time>{new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>{l.msg}</li>
              ))}
            </ul>
          </details>
        </aside>
      </div>}
    </div>
  );
}

/** While a roast is being made: what it's doing now, what it just did and how long it has taken. */
function Cooking({ log }: { log: { at: number; msg: string }[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = Math.max(0, Math.round((now - (log[0]?.at ?? now)) / 1000));
  const last = log.slice(-4);
  return (
    <section className="cooking" aria-label="What the agent is doing">
      <div className="fire-pot" aria-hidden="true"><Flame size={84} /><i /><i /><i /></div>
      <ol role="log" aria-live="polite">
        {last.map((l, i) => <li key={`${l.at}-${l.msg}`} className={i === last.length - 1 ? "now" : ""}>{l.msg}</li>)}
      </ol>
      <time>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</time>
    </section>
  );
}

function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Says whether the copy worked, because a browser can refuse it. */
function CopyLink() {
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 2500);
    return () => clearTimeout(t);
  }, [said]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setSaid("Copied");
    } catch {
      setSaid("Copy it from the address bar");
    }
  };
  return <button className="btn ghost sm share" aria-live="polite" onClick={copy}>{said ?? "Copy link"}</button>;
}
