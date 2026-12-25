import { useLiveQuery } from "./live";
import { Renderer } from "@openuidev/react-lang";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { roastLibrary, withCode } from "./openui/library";
import { useEffect, useRef, useState } from "react";
import { Diff, ScoreRing, StatusPill, repoName } from "./ui";
import { evidenceStages, entireReview, proofStory, runReceipt } from "./runEvidence";
import { RunReceiptPanel } from "./RunReceiptPanel";
import { ProofPanel } from "./ProofPanel";

export default function RoastView({ id, onBack }: { id: Id<"roasts">; onBack: () => void }) {
  const r = useLiveQuery(api.roasts.get, { id });
  // Name the tab after the roast, so a shared or bookmarked page says what it is.
  useEffect(() => {
    if (!r) return;
    const prev = document.title;
    document.title = `${repoName(r.repoUrl)}${typeof r.score === "number" ? ` · ${r.score}/100` : ""} · Roast and Fix`;
    return () => void (document.title = prev);
  }, [r?.repoUrl, r?.score]);
  if (r === undefined) return <main className="view"><div className="skel big" /></main>;
  if (r === null)
    return (
      <main className="view">
        <p className="empty">That roast doesn't exist. <button className="link" onClick={onBack}>Back to the grill</button></p>
      </main>
    );

  const live = r.status === "queued" || r.status === "running" || r.status === "reviewing";
  const stages = evidenceStages(r);
  const review = entireReview(r);
  const receipt = runReceipt(r);
  const story = proofStory(r);
  const downloadReceipt = () => save("roast-and-fix-receipt.json", JSON.stringify(receipt, null, 2) + "\n", "application/json");
  // Older runs kept only the first 200 lines of a diff, and half a patch doesn't apply.
  const patch = r.fixDiff?.startsWith("diff --git") && (r.tests || r.fixDiff.split("\n").length < 199) ? r.fixDiff : null;

  return (
    <main className="view">
      <button className="link back" onClick={onBack}>← All roasts</button>
      <header className="vhead">
        <ScoreRing score={r.score} size={96} />
        <div>
          <a className="vrepo" href={r.repoUrl} target="_blank" rel="noreferrer">{repoName(r.repoUrl)}</a>
          <h1 className="h3">{r.verdict ?? r.step}</h1>
          <div className="vmeta">
            <StatusPill status={r.status} />
            <span>{r.lang === "hi" ? "हिन्दी" : "English"}</span>
            {r.model && <span>{r.model}</span>}
            {r.tokens && <span>{(r.tokens.input + r.tokens.output).toLocaleString()} tokens</span>}
          </div>
        </div>
        <CopyLink />
      </header>

      <ol className="pipe" aria-label="Pipeline progress">
        {stages.map(({ name, state, note }) => (
          <li key={name} className={state} aria-label={name + ": " + note} title={note}>
            <i aria-hidden="true" />
            {name}
          </li>
        ))}
      </ol>
      {live && <p className="step"><i className="dot" /> {r.step}</p>}
      {r.error && <p className="err box">{r.error}</p>}

      <div className="vgrid">
        <div className="vmain">
          {r.audioUrl && <Player src={r.audioUrl} label={r.lang === "hi" ? "Hear it in Hindi" : "Hear it out loud"} />}

          {r.report ? (
            <div className="report-wrap" lang={r.lang === "hi" ? "hi" : undefined}>
              <Renderer library={roastLibrary} response={r.report} isStreaming={!r.reportDone} />
            </div>
          ) : r.roastText ? (
            <div className="report-wrap">
              <blockquote className="ou-roast">{withCode(r.lang === "hi" && r.roastHindi ? r.roastHindi : r.roastText)}</blockquote>
            </div>
          ) : live ? (
            <div className="report-wrap waiting">
              <p>The agent is reading your code. The report will stream in here.</p>
            </div>
          ) : null}

          {r.lang === "hi" && r.roastText && (
            <details className="fold">
              <summary>Read it in English</summary>
              <p>{r.roastText}</p>
            </details>
          )}

          {story && <ProofPanel story={story} check={r.check} />}

          {r.fixDiff && (
            <section className="panel">
              <h3>The diff <code>{r.fixPath}</code></h3>
              {r.fixExplanation && <p className="muted">{r.fixExplanation}</p>}
              <Diff text={r.fixDiff} />
              {patch && (
                <div className="take">
                  <button type="button" className="btn ghost sm" onClick={() => save("roast-fix.patch", patch.endsWith("\n") ? patch : patch + "\n", "text/x-patch")}>
                    Download the fix
                  </button>
                  <p className="muted">Then run <code>git apply roast-fix.patch</code> in your copy of the repo.</p>
                </div>
              )}
            </section>
          )}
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
                      <b>{g.key}</b>
                      <span className={`g g-${g.outcome ?? g.status}`}>{g.outcome ?? g.status}</span>
                      {typeof g.findings === "number" && <em>{g.findings} findings</em>}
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
              {r.log.map((l, n) => (
                <li key={n}><time>{new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>{l.msg}</li>
              ))}
            </ul>
          </details>
        </aside>
      </div>
    </main>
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

/** A custom audio player: one big button, a scrubbable bar and bars that move while it plays. */
function Player({ src, label }: { src: string; label: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [d, setD] = useState(0);
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const time = () => setT(a.currentTime);
    const meta = () => setD(Number.isFinite(a.duration) ? a.duration : 0);
    const end = () => setPlaying(false);
    a.addEventListener("timeupdate", time);
    a.addEventListener("loadedmetadata", meta);
    a.addEventListener("durationchange", meta);
    a.addEventListener("ended", end);
    return () => {
      a.removeEventListener("timeupdate", time);
      a.removeEventListener("loadedmetadata", meta);
      a.removeEventListener("durationchange", meta);
      a.removeEventListener("ended", end);
    };
  }, []);
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) a.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    else {
      a.pause();
      setPlaying(false);
    }
  };
  const fmt = (x: number) => `${Math.floor(x / 60)}:${String(Math.floor(x % 60)).padStart(2, "0")}`;
  return (
    <div className={playing ? "player on" : "player"}>
      <audio ref={audio} src={src} preload="metadata" />
      <button className="play" onClick={toggle} aria-label={playing ? "Pause the roast" : "Play the roast"}>
        {playing ? (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M7 5h4v14H7zM13 5h4v14h-4z" /></svg>
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z" /></svg>
        )}
      </button>
      <div className="pl-body">
        <div className="pl-top">
          <span>{label}</span>
          <span className="bars" aria-hidden="true">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ animationDelay: `${(i * 97) % 600}ms` }} />)}</span>
          <time>{fmt(t)} / {fmt(d)}</time>
        </div>
        <input
          className="scrub"
          type="range"
          min={0}
          max={d || 0}
          step={0.1}
          value={t}
          aria-label="Seek"
          onChange={(e) => {
            const a = audio.current;
            if (a) a.currentTime = Number(e.target.value);
          }}
          style={{ ["--pct" as string]: d ? `${(t / d) * 100}%` : "0%" }}
        />
      </div>
    </div>
  );
}
