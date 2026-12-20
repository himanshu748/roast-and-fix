import { useLiveQuery } from "./live";
import { Renderer } from "@openuidev/react-lang";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { roastLibrary } from "./openui/library";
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
          {r.audioUrl && (
            <div className="player">
              <span>Hear it {r.lang === "hi" ? "in Hindi" : "out loud"}</span>
              <audio controls src={r.audioUrl} />
            </div>
          )}

          {r.report ? (
            <div className="report-wrap" lang={r.lang === "hi" ? "hi" : undefined}>
              <Renderer library={roastLibrary} response={r.report} isStreaming={!r.reportDone} />
            </div>
          ) : r.roastText ? (
            <div className="report-wrap">
              <blockquote className="ou-roast">{r.lang === "hi" && r.roastHindi ? r.roastHindi : r.roastText}</blockquote>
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
