import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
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
import { CountUp, Embers, Marquee, Reveal, reducedMotion } from "./motion";
import { featuredRun } from "./runEvidence";

type Lang = "en" | "hi";
const PENDING = "raf:pending";
const SAMPLES = ["jonschlinkert/is-odd", "expressjs/cors", "tj/commander.js"];

const STEPS = [
  ["Sandbox", "A fresh Daytona sandbox clones your repo and runs its own install, tests and lint. Nothing runs on our servers."],
  ["Roast", "A Gemini agent reads the code with real tools, then writes a roast about this repo, not a template."],
  ["Report", "The agent designs your report in OpenUI Lang. It streams in as live UI, a different screen for every repo."],
  ["Voice", "AssemblyAI TTS-1.1 reads the roast out loud, in English or Hindi."],
  ["Fix", "The repo's own tests run before and after the fix, and a fix that breaks them never ships. The rest goes to Entire, where review agents score it."],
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
      const next = read();
      const swap = () => {
        flushSync(() => setId(next));
        window.scrollTo({ top: 0 });
      };
      // Page changes cross-fade through the View Transitions API where the browser has it.
      const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
      if (doc.startViewTransition && !reducedMotion()) doc.startViewTransition(swap);
      else swap();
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
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);

  return (
    <div className="app">
      <div className="grain" aria-hidden="true" />
      <a className="skip" href="#main">Skip to content</a>
      <nav className={scrolled ? "nav scrolled" : "nav"}>
        <a href="#/" className="brand" onClick={() => go(null)} aria-label="Roast and Fix, home">
          <Flame /> <span className="w">Roast</span><i>&amp;</i><span className="w">Fix</span>
        </a>
        <div className="navlinks">
          <a href="#cook" onClick={(e) => jump(e, "cook", go)}>Watch one cook</a>
          <a href="#live" onClick={(e) => jump(e, "live", go)}>On the grill</a>
          <a href="#how" onClick={(e) => jump(e, "how", go)}>How</a>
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

      <div id="main">{route ? <RoastView id={route} onBack={() => go(null)} /> : <Landing onOpen={go} />}</div>

      <footer className="foot">
        <div className="foot-row">
          <p>Built for Convex Build Break, Week 2. Roasts are jokes about code, never about people.</p>
          <a href="https://github.com/himanshu748/roast-and-fix" target="_blank" rel="noreferrer"><GitHubIcon /> Source on GitHub</a>
        </div>
        <div className="wordmark" aria-hidden="true">Roast<i>&amp;</i>Fix</div>
      </footer>
    </div>
  );
}

function jump(e: React.MouseEvent, id: string, go: (r: null) => void) {
  e.preventDefault();
  if (location.hash.startsWith("#/r/")) go(null);
  setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth" }), 30);
}

function Landing({ onOpen }: { onOpen: (id: Id<"roasts">) => void }) {
  const list = useLiveQuery(api.roasts.list, {});
  const featured = featuredRun(list ?? []);
  const ticker = (list ?? [])
    .filter((r) => r.verdict && typeof r.score === "number")
    .slice(0, 12)
    .map((r) => (
      <button key={r._id} className="tick" onClick={() => onOpen(r._id)}>
        <b className={`tone-${tone(r.score)}`}>{r.score}</b> {repoName(r.repoUrl)} <em>{r.verdict}</em>
      </button>
    ));
  return (
    <main>
      <Hero onOpen={onOpen} />
      {featured && (
        <section className="featured-run" aria-label="Recorded public run">
          <div>
            <p className="eyebrow">REAL RUN · NO SIGN-IN REQUIRED</p>
            <h2>{repoName(featured.repoUrl)}</h2>
            <p>{featured.proved ? "A check failed on the old code and passes on the fix." : featured.testsHeld ? "The repo's own tests passed after the fix." : featured.mergeable ? "Entire reported the fix mergeable." : "Explore an actual completed roast."} Read the recorded report and see what each stage produced.</p>
          </div>
          <button type="button" className="btn ghost" onClick={() => onOpen(featured._id)}>Explore recorded run →</button>
        </section>
      )}
      <Marquee items={ticker} label="Latest roasts" />

      <section id="cook" className="cook">
        <div className="cook-copy">
          <Reveal as="p" className="eyebrow">01 · Watch one cook</Reveal>
          <Reveal as="div">
            <h2 className="h2">The report is <em>designed by the agent</em>, live.</h2>
          </Reveal>
          <Reveal as="p" className="body" delay={80}>
            No template. The agent answers in OpenUI Lang, and the screen builds itself while it writes: a security mess
            gets a severity board, a tidy repo gets one nit and a short verdict.
          </Reveal>
          <Numbers list={list} />
        </div>
        <Reveal className="cook-demo" delay={120}>
          <DemoReport />
        </Reveal>
      </section>

      <Section id="live" eyebrow="02 · On the grill" title={<>Fresh roasts, <em>still smoking.</em></>}>
        <Feed list={list} onOpen={onOpen} />
      </Section>

      <Section id="how" eyebrow="03 · How it works" title={<>Five steps. <em>One real fix.</em></>}>
        <ol className="chapters">
          {STEPS.map(([t, d], i) => (
            <Reveal as="li" key={t} delay={i * 60}>
              <span className="n">{String(i + 1).padStart(2, "0")}</span>
              <h3>{t}</h3>
              <p>{d}</p>
            </Reveal>
          ))}
        </ol>
      </Section>

      <Section id="stack" eyebrow="04 · The stack" title={<>Seven tools, <em>each doing real work.</em></>}>
        <ul className="stack">
          {STACK.map(([k, v], i) => (
            <Reveal as="li" key={k} delay={i * 40}>
              <span className="k">{k}</span>
              <p>{v}</p>
            </Reveal>
          ))}
        </ul>
      </Section>

      <section className="cta">
        <Reveal as="p" className="eyebrow">05 · Your turn</Reveal>
        <button className="cta-big" onClick={() => {
          window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
          setTimeout(() => document.querySelector<HTMLInputElement>(".field input")?.focus(), 500);
        }}>
          <span>Roast</span> <em>mine.</em>
        </button>
        <p className="body">Got a repo you're secretly proud of? Let's see if it survives.</p>
      </section>
    </main>
  );
}

const tone = (s?: number) => (typeof s !== "number" ? "idle" : s >= 75 ? "good" : s >= 45 ? "warn" : "fire");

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
      <Embers />
      <div className="hero-inner">
        <p className="badge"><i className="dot" /> Convex Build Break · Week 2</p>
        <h1 className="h1">
          <span className="line"><span className="word">Your</span> <span className="word serif">repo,</span></span>
          <span className="line"><span className="word ember">roasted.</span></span>
          <span className="line"><span className="word serif">Then</span> <span className="word">fixed.</span></span>
        </h1>
        <div className="hero-foot">
          <p className="lede">
            Paste a public GitHub repo. An agent runs it in a sandbox, roasts it out loud and ships one real fix that
            review agents check before it merges.
          </p>
          <div className="hero-form">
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
            {err && <p className="err" role="alert">{err}</p>}
            <div className="opts">
              <div className="seg" role="radiogroup" aria-label="Roast language">
                <button type="button" role="radio" aria-checked={lang === "en"} className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>
                  English
                </button>
                <button type="button" role="radio" aria-checked={lang === "hi"} className={lang === "hi" ? "on deva" : "deva"} onClick={() => setLang("hi")}>
                  हिन्दी
                </button>
              </div>
              <span className="samples">
                Try{" "}
                {SAMPLES.map((s) => (
                  <button key={s} type="button" className="chip" onClick={() => setUrl(`https://github.com/${s}`)}>
                    {s}
                  </button>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

/** The landing demo is real OpenUI: a sample report streamed into the same Renderer the app uses. */
function DemoReport() {
  const [n, setN] = useState(0);
  const reduce = useMemo(() => reducedMotion(), []);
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

function Numbers({ list: rows }: { list: Row[] | undefined }) {
  const list = rows ?? [];
  const served = list.filter((r) => r.status === "done");
  const scored = list.filter((r) => typeof r.score === "number");
  const avg = scored.length ? Math.round(scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length) : null;
  const items: [number | null, string][] = [
    [rows ? list.length : null, "repos on the grill"],
    [rows ? served.length : null, "roasts served"],
    [rows ? list.filter((r) => r.mergeable).length : null, "fixes passed review"],
    [avg, "average health"],
  ];
  return (
    <dl className="numbers">
      {items.map(([v, l]) => (
        <div key={l}>
          <dt>{l}</dt>
          <dd><CountUp value={v} /></dd>
        </div>
      ))}
    </dl>
  );
}

function Feed({ list, onOpen }: { list: Row[] | undefined; onOpen: (id: Id<"roasts">) => void }) {
  if (list === undefined) return <div className="feed">{[0, 1, 2].map((i) => <div key={i} className="card skel" />)}</div>;
  if (!list.length) return <p className="empty">The grill is cold. Be the first to roast a repo.</p>;
  return (
    <div className="feed">
      {list.map((r, i) => (
        <Reveal key={r._id} delay={Math.min(i, 6) * 50}>
          <button className={`card tone-${tone(r.score)}`} onClick={() => onOpen(r._id)}>
            <div className="card-top">
              <ScoreRing score={r.score} size={46} />
              <StatusPill status={r.status} />
            </div>
            <b className="repo">{repoName(r.repoUrl)}</b>
            <p className="verdict">{r.verdict ?? r.step}</p>
            <span className="meta">
              {r.userName} · {timeAgo(r._creationTime)}
              {r.lang === "hi" ? " · हिन्दी" : ""}
              {r.mergeable ? " · fix passed review" : ""}
            </span>
          </button>
        </Reveal>
      ))}
    </div>
  );
}
