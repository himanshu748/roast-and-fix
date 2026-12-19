import { useEffect, useMemo, useState } from "react";
import { useConvexAuth, useMutation } from "convex/react";
import { httpMutation, useLiveQuery, useSettledAuth } from "./live";
import { ConvexError } from "convex/values";
import { useAuth } from "@workos-inc/authkit-react";
import { Renderer } from "@openuidev/react-lang";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { roastLibrary, REPORT_EXAMPLE } from "./openui/library";
import { Flame, GitHubIcon, ScoreRing, Section, StatusPill, repoName, timeAgo } from "./ui";
import RoastView from "./RoastView";

type Lang = "en" | "hi";
const PENDING = "raf:pending";
const SAMPLES = ["jonschlinkert/is-odd", "expressjs/cors", "tj/commander.js"];

const STEPS = [
  ["Sandbox", "A fresh Daytona sandbox clones your repo and runs its own install, tests and lint. Nothing runs on our servers."],
  ["Roast", "A Gemini agent reads the code with real tools, then writes a roast about this repo, not a template."],
  ["Report", "The agent designs your report in OpenUI Lang. It streams in as live UI, a different screen for every repo."],
  ["Voice", "AssemblyAI TTS-1.1 reads the roast out loud, in English or Hindi."],
  ["Fix", "One small, safe fix goes to Entire as a Change. Entire's review agents score it, and it auto-merges if they pass it."],
] as const;

const STACK = [
  ["Convex", "Realtime database, scheduler, file storage and every live update on this page."],
  ["Daytona", "A throwaway v2 sandbox per roast. Untrusted code never touches the app."],
  ["Entire", "Native repo, Changes, free Code and Slop review agents, auto-merge."],
  ["AssemblyAI", "TTS-1.1 voices: Montgomery in English, Shubham in Hindi."],
  ["Sentry", "Agent tracing: every model call, tool call and token, plus errors."],
  ["WorkOS", "AuthKit sign-in, verified by Convex as a JWT."],
  ["OpenUI", "The report is generated UI: the agent answers with a screen, not a wall of text."],
] as const;

function useRoute(): [Id<"roasts"> | null, (id: Id<"roasts"> | null) => void] {
  const read = () => (location.hash.match(/^#\/r\/(\w+)/)?.[1] as Id<"roasts"> | undefined) ?? null;
  const [id, setId] = useState(read);
  useEffect(() => {
    const on = () => {
      setId(read());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [id, (next) => (location.hash = next ? `#/r/${next}` : "#/")];
}

export default function App() {
  const { isAuthenticated, isLoading } = useSettledAuth();
  const { signIn, signOut, user } = useAuth();
  const [route, go] = useRoute();

  return (
    <div className="app">
      <div className="glow" aria-hidden="true" />
      <nav className="nav">
        <a href="#/" className="brand" onClick={() => go(null)}>
          <Flame /> Roast<span>&amp;</span>Fix
        </a>
        <div className="navlinks">
          <a href="#how" onClick={(e) => jump(e, "how", go)}>How it works</a>
          <a href="#live" onClick={(e) => jump(e, "live", go)}>Live</a>
          <a href="#stack" onClick={(e) => jump(e, "stack", go)}>Stack</a>
        </div>
        <div className="navauth">
          {isLoading && !user ? null : isAuthenticated || user ? (
            <>
              <span className="who">{user?.firstName ?? user?.email}</span>
              <button className="btn ghost sm" onClick={() => signOut()}>Sign out</button>
            </>
          ) : (
            <button className="btn ghost sm" onClick={() => signIn()}>Sign in</button>
          )}
        </div>
      </nav>

      {route ? <RoastView id={route} onBack={() => go(null)} /> : <Landing onOpen={go} />}

      <footer className="foot">
        <div className="brand small"><Flame size={16} /> Roast<span>&amp;</span>Fix</div>
        <p>Built for Convex Build Break, Week 1. Roasts are jokes about code, never about people.</p>
        <a href="https://github.com/himanshu748/roast-and-fix" target="_blank" rel="noreferrer"><GitHubIcon /> Source</a>
      </footer>
    </div>
  );
}

function jump(e: React.MouseEvent, id: string, go: (r: null) => void) {
  e.preventDefault();
  if (location.hash.startsWith("#/r/")) go(null);
  setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 30);
}

function Landing({ onOpen }: { onOpen: (id: Id<"roasts">) => void }) {
  const list = useLiveQuery(api.roasts.list, {});
  return (
    <main>
      <Hero onOpen={onOpen} />
      <Numbers list={list ?? []} />
      <Section id="live" eyebrow="Live from the grill" title={<>Fresh roasts, <em>streaming in</em></>}>
        <Feed list={list} onOpen={onOpen} />
      </Section>
      <Section id="how" eyebrow="How it works" title={<>Five steps. <em>One real fix.</em></>}>
        <ol className="steps">
          {STEPS.map(([t, d], i) => (
            <li key={t}>
              <span className="n">{String(i + 1).padStart(2, "0")}</span>
              <h3>{t}</h3>
              <p>{d}</p>
            </li>
          ))}
        </ol>
      </Section>
      <Section id="stack" eyebrow="The stack" title={<>Seven partners, <em>each doing real work</em></>}>
        <div className="stack">
          {STACK.map(([k, v]) => (
            <div key={k} className={k === "OpenUI" ? "tile wide" : "tile"}>
              <b>{k}</b>
              <p>{v}</p>
            </div>
          ))}
        </div>
      </Section>
      <section className="cta">
        <h2 className="h2">Got a repo you're secretly proud of?</h2>
        <p>Let's see if it survives.</p>
        <button className="btn fire lg" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
          <Flame size={18} /> Roast mine
        </button>
      </section>
    </main>
  );
}

function Hero({ onOpen }: { onOpen: (id: Id<"roasts">) => void }) {
  const { isAuthenticated } = useConvexAuth();
  const { signIn, user, getAccessToken } = useAuth();
  const start = useMutation(api.roasts.start);
  const signedIn = isAuthenticated || Boolean(user);
  const [url, setUrl] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Keep what they typed across the sign-in redirect.
  useEffect(() => {
    const saved = sessionStorage.getItem(PENDING);
    if (saved) {
      const p = JSON.parse(saved) as { url: string; lang: Lang };
      setUrl(p.url);
      setLang(p.lang);
      sessionStorage.removeItem(PENDING);
    }
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!signedIn) {
      sessionStorage.setItem(PENDING, JSON.stringify({ url, lang }));
      signIn();
      return;
    }
    setBusy(true);
    try {
      const args = { repoUrl: url, lang, firstName: user?.firstName ?? undefined };
      // The live socket is the normal path; if it never authenticated, send the same mutation over HTTP.
      onOpen(isAuthenticated ? await start(args) : await httpMutation(api.roasts.start, args, await getAccessToken()));
    } catch (e) {
      setErr(e instanceof ConvexError ? String(e.data) : "Something went wrong on our side. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="hero">
      <div className="hero-copy">
        <p className="badge"><i className="dot" /> Convex Build Break · Week 1</p>
        <h1 className="h1">
          Your repo.<br />
          <span className="ember">Roasted.</span><br />
          Then fixed.
        </h1>
        <p className="lede">
          Paste a public GitHub repo. An agent runs it in a sandbox, roasts it out loud and ships one real fix that
          review agents check before it merges.
        </p>
        <form className="omni" onSubmit={submit}>
          <label className="field">
            <GitHubIcon />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="github.com/owner/repo"
              aria-label="GitHub repo URL"
              spellCheck={false}
            />
          </label>
          <button className="btn fire" disabled={!url.trim() || busy}>
            {busy ? "Lighting…" : signedIn ? "Roast it" : "Sign in & roast"}
          </button>
        </form>
        {err && <p className="err">{err}</p>}
        <div className="opts">
          <span>Roast me in</span>
          <div className="seg" role="radiogroup" aria-label="Roast language">
            <button type="button" role="radio" aria-checked={lang === "en"} className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
              English
            </button>
            <button type="button" role="radio" aria-checked={lang === "hi"} className={lang === "hi" ? "on deva" : "deva"} onClick={() => setLang("hi")}>
              हिन्दी
            </button>
          </div>
        </div>
        <p className="samples">
          Try{" "}
          {SAMPLES.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => setUrl(`https://github.com/${s}`)}>
              {s}
            </button>
          ))}
        </p>
      </div>
      <DemoReport />
    </header>
  );
}

/** The landing demo is real OpenUI: a sample report streamed into the same Renderer the app uses. */
function DemoReport() {
  const [n, setN] = useState(0);
  const reduce = useMemo(() => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches, []);
  useEffect(() => {
    if (reduce) return setN(REPORT_EXAMPLE.length);
    if (n >= REPORT_EXAMPLE.length) {
      const t = setTimeout(() => setN(0), 6000);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setN((x) => Math.min(REPORT_EXAMPLE.length, x + 7)), 18);
    return () => clearTimeout(t);
  }, [n, reduce]);
  const streaming = n < REPORT_EXAMPLE.length;
  return (
    <div className="demo" aria-label="Example roast report">
      <div className="demo-bar">
        <span /> <span /> <span />
        <p>some-dev/weekend-project</p>
        <em className={streaming ? "live" : ""}>{streaming ? "streaming" : "OpenUI"}</em>
      </div>
      <div className="demo-body">
        <Renderer library={roastLibrary} response={REPORT_EXAMPLE.slice(0, n)} isStreaming={streaming} />
      </div>
    </div>
  );
}

type Row = {
  _id: Id<"roasts">;
  _creationTime: number;
  repoUrl: string;
  userName: string;
  status: string;
  step: string;
  verdict?: string;
  score?: number;
  lang?: string;
  mergeable?: boolean;
};

function Numbers({ list }: { list: Row[] }) {
  const served = list.filter((r) => r.status === "done");
  const scored = list.filter((r) => typeof r.score === "number");
  const avg = scored.length ? Math.round(scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length) : null;
  const items = [
    [String(list.length), "repos on the grill"],
    [String(served.length), "roasts served"],
    [String(list.filter((r) => r.mergeable).length), "fixes passed review"],
    [avg === null ? "–" : String(avg), "average health score"],
  ];
  return (
    <div className="numbers">
      {items.map(([v, l]) => (
        <div key={l}>
          <b>{v}</b>
          <span>{l}</span>
        </div>
      ))}
    </div>
  );
}

function Feed({ list, onOpen }: { list: Row[] | undefined; onOpen: (id: Id<"roasts">) => void }) {
  if (list === undefined) return <div className="feed">{[0, 1, 2].map((i) => <div key={i} className="card skel" />)}</div>;
  if (!list.length) return <p className="empty">The grill is cold. Be the first to roast a repo.</p>;
  return (
    <div className="feed">
      {list.map((r) => (
        <button key={r._id} className="card" onClick={() => onOpen(r._id)}>
          <div className="card-top">
            <ScoreRing score={r.score} size={46} />
            <StatusPill status={r.status} />
          </div>
          <b className="repo">{repoName(r.repoUrl)}</b>
          <p className="verdict">{r.verdict ?? r.step}</p>
          <span className="meta">
            {r.userName} · {timeAgo(r._creationTime)}
            {r.lang === "hi" ? " · हिन्दी" : ""}
          </span>
        </button>
      ))}
    </div>
  );
}
