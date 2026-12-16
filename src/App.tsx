import { useState } from "react";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuth } from "@workos-inc/authkit-react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

const STACK = [
  ["Convex", "realtime state, scheduler, file storage"],
  ["Daytona", "v2 sandbox runs the untrusted repo"],
  ["Entire", "fix lands as a Trail, free review agents score it"],
  ["AssemblyAI", "TTS-1.1 reads the roast in Hindi"],
  ["Sentry", "agent tracing on every model and tool call"],
  ["WorkOS", "AuthKit sign-in"],
];

export default function App() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signIn, signOut, user } = useAuth();
  const [url, setUrl] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [selected, setSelected] = useState<Id<"roasts"> | null>(null);
  const start = useMutation(api.roasts.start);
  const list = useQuery(api.roasts.list) ?? [];

  async function go(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      setSelected(await start({ repoUrl: url }));
      setUrl("");
    } catch (e) {
      setErr((e as Error).message.replace(/^.*Uncaught Error: /, "").split("\n")[0]);
    }
  }

  return (
    <main>
      <header>
        <h1>🔥 Roast and Fix</h1>
        <p className="tag">Paste a GitHub repo. Get roasted out loud in Hindi. Get one real fix, reviewed by agents and merged on Entire.</p>
        <div className="auth">
          {isLoading ? null : isAuthenticated ? (
            <>
              <span>Hi {user?.firstName ?? user?.email}</span>
              <button className="ghost" onClick={() => signOut()}>Sign out</button>
            </>
          ) : (
            <button onClick={() => signIn()}>Sign in to roast</button>
          )}
        </div>
      </header>

      <form onSubmit={go} className="roastbox">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://github.com/owner/repo"
          disabled={!isAuthenticated}
        />
        <button disabled={!isAuthenticated || !url}>Roast it</button>
      </form>
      {err && <p className="err">{err}</p>}

      <div className="grid">
        <section className="feed">
          <h2>Live roasts</h2>
          {list.length === 0 && <p className="muted">No roasts yet. Be the first.</p>}
          {list.map((r) => (
            <button key={r._id} className={`row ${selected === r._id ? "on" : ""}`} onClick={() => setSelected(r._id)}>
              <span className="repo">{r.repoUrl.replace("https://github.com/", "")}</span>
              <span className={`pill ${r.status}`}>{r.status}</span>
              <span className="muted small">{r.verdict ?? r.step}</span>
            </button>
          ))}
        </section>
        <section className="detail">{selected ? <Roast id={selected} /> : <Stack />}</section>
      </div>
    </main>
  );
}

function Stack() {
  return (
    <div>
      <h2>How it works</h2>
      <ol className="how">
        <li>A Daytona v2 sandbox clones the repo and runs its own checks.</li>
        <li>A Gemini agent reads the code with tools, writes the roast and one small fix. Sentry traces every model and tool call.</li>
        <li>AssemblyAI TTS-1.1 reads the roast in Hindi.</li>
        <li>The fix is pushed to Entire as a Trail. Entire's free Code review and Slop agents score it, and auto-merge takes it when the gates pass.</li>
      </ol>
      <ul className="stack">
        {STACK.map(([k, v]) => (
          <li key={k}><b>{k}</b> {v}</li>
        ))}
      </ul>
    </div>
  );
}

function Roast({ id }: { id: Id<"roasts"> }) {
  const r = useQuery(api.roasts.get, { id });
  if (r === undefined) return <p className="muted">Loading…</p>;
  if (r === null) return <p className="muted">Roast not found.</p>;
  return (
    <div>
      <h2>{r.repoUrl.replace("https://github.com/", "")}</h2>
      <p className={`pill ${r.status}`}>{r.step}</p>
      {r.error && <p className="err">{r.error}</p>}
      {r.verdict && (
        <div className="verdict">
          <span className="score">{r.score}</span>
          <div>
            <h3>{r.verdict}</h3>
            {r.model && (
              <p className="muted small">
                {r.model} · {r.tokens?.input ?? 0} in / {r.tokens?.output ?? 0} out tokens
              </p>
            )}
          </div>
        </div>
      )}
      {r.audioUrl && <audio controls src={r.audioUrl} className="audio" />}
      {r.roastText && <blockquote>{r.roastText}</blockquote>}
      {r.roastHindi && <p className="hindi">{r.roastHindi}</p>}
      {r.issues && r.issues.length > 0 && (
        <>
          <h3>What the agent found</h3>
          <ul className="issues">
            {r.issues.map((i, n) => (
              <li key={n}><span className={`sev ${i.severity}`}>{i.severity}</span> {i.title} {i.file && <code>{i.file}</code>}</li>
            ))}
          </ul>
        </>
      )}
      {r.fixDiff && (
        <>
          <h3>The fix: <code>{r.fixPath}</code></h3>
          <p>{r.fixExplanation}</p>
          <pre className="diff">{r.fixDiff}</pre>
        </>
      )}
      {(r.trailNumber || r.trailUrl) && (
        <div className="trail">
          <h3>Entire Trail {r.trailNumber ? `#${r.trailNumber}` : ""}</h3>
          {r.trailUrl && <a href={r.trailUrl} target="_blank" rel="noreferrer">Open on Entire</a>}
          <p>{r.mergeable ? "✅ Gates passed, auto-merge is on" : "Review agents are working…"}</p>
          <ul className="issues">
            {(r.gates ?? []).map((g) => (
              <li key={g.key}>
                <b>{g.key}</b> {g.status}
                {g.outcome ? ` · ${g.outcome}` : ""}
                {typeof g.findings === "number" ? ` · ${g.findings} findings` : ""}
                {g.rationale && <div className="muted small">{g.rationale}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details>
        <summary>Pipeline log</summary>
        <ul className="log">
          {r.log.map((l, n) => (
            <li key={n}><span className="muted">{new Date(l.at).toLocaleTimeString()}</span> {l.msg}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
