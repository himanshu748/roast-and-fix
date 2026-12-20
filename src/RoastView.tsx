import { useLiveQuery } from "./live";
import { Renderer } from "@openuidev/react-lang";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { roastLibrary, withCode } from "./openui/library";
import { useEffect, useRef, useState } from "react";
import { Diff, ScoreRing, StatusPill, repoName } from "./ui";

const PIPE = [
  ["Sandbox", /sandbox|clon|checks/i],
  ["Roast", /agent|reading/i],
  ["Report", /report/i],
  ["Voice", /record|voice/i],
  ["Fix", /entire|trail|review|shipping|fix/i],
] as const;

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
  // Which pipeline stage the log has reached.
  const reached = PIPE.reduce((acc, [, re], i) => (r.log.some((l) => re.test(l.msg)) ? i : acc), -1);
  const finished = r.status === "done";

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
        <button className="btn ghost sm share" onClick={() => navigator.clipboard?.writeText(location.href)}>Copy link</button>
      </header>

      <ol className="pipe" aria-label="Pipeline progress">
        {PIPE.map(([name], i) => {
          const state = r.status === "failed" && i === reached ? "bad" : finished || i < reached ? "done" : i === reached && live ? "now" : "todo";
          return (
            <li key={name} className={state}>
              <i />
              {name}
            </li>
          );
        })}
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

          {r.fixDiff && (
            <section className="panel">
              <h3>The diff <code>{r.fixPath}</code></h3>
              {r.fixExplanation && <p className="muted">{r.fixExplanation}</p>}
              <Diff text={r.fixDiff} />
            </section>
          )}
        </div>

        <aside className="vside">
          <section className="panel">
            <h3>Entire review</h3>
            {r.trailNumber || r.trailUrl ? (
              <>
                <p className={`gate-head ${r.mergeable ? "ok" : ""}`}>
                  {r.mergeable ? "Passed. Auto-merge is on." : "Review agents are scoring the fix…"}
                </p>
                <ul className="gates">
                  {(r.gates ?? []).map((g) => (
                    <li key={g.key}>
                      <b>{g.key}</b>
                      <span className={`g g-${g.outcome ?? g.status}`}>{g.outcome ?? g.status}</span>
                      {typeof g.findings === "number" && <em>{g.findings} findings</em>}
                    </li>
                  ))}
                </ul>
                {r.trailUrl && <a className="btn ghost sm" href={r.trailUrl} target="_blank" rel="noreferrer">Open on Entire</a>}
              </>
            ) : (
              <p className="muted">{r.fixDiff ? "The fix is on its way to Entire." : finished ? "No fix this time." : "Waiting for the fix."}</p>
            )}
          </section>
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
