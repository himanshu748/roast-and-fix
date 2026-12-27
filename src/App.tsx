import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import NumbersPage from "./NumbersPage";
import { CountUp, Embers, Marquee, Reveal, reducedMotion } from "./motion";
import { featuredRun, proofStory } from "./runEvidence";
import { diffRows, excerpt } from "./diff";
import { Burn } from "./Burn";
import { StepArt } from "./StepArt";
import { press, swapPage } from "./morph";
import { normalizeRepo } from "../server/repo";

type Lang = "en" | "hi";
const PENDING = "raf:pending";
const SAMPLES = ["jonschlinkert/is-odd", "expressjs/cors", "tj/commander.js"];

const STEPS = [
  ["Sandbox", "A fresh Daytona sandbox clones your repo and runs its own install, tests and lint. Nothing runs on our servers."],
  ["Roast", "A Gemini agent reads the code with real tools, then writes a roast about this repo, not a template."],
  ["Report", "The agent designs your report in OpenUI Lang. It streams in as live UI, a different screen for every repo."],
  ["Fix", "The repo's own tests run before and after the fix, and a fix that breaks them never ships. The rest goes to Entire, where review agents score it."],
] as const;

const STACK = [
  ["Convex", "Realtime database, scheduler and every live update on this page."],
  ["Daytona", "A throwaway v2 sandbox per roast. Untrusted code never touches the app."],
  ["Entire", "Native repo, Changes, free Code and Slop review agents, auto-merge."],
  ["Sentry", "Agent tracing: every model call, tool call and token, plus errors."],
  ["WorkOS", "AuthKit sign-in, verified by Convex as a JWT."],
  ["OpenUI", "The report is generated UI: the agent answers with a screen, not a wall of text."],
] as const;

const NUMBERS = "numbers";
type Route = Id<"roasts"> | typeof NUMBERS | null;
const readRoute = (): Route =>
  location.hash === "#/numbers" ? NUMBERS : ((location.hash.match(/^#\/r\/(\w+)/)?.[1] as Id<"roasts"> | undefined) ?? null);

function useRoute(): [Route, (id: Id<"roasts"> | null) => void] {
  const [id, setId] = useState(readRoute);
  useEffect(() => {
    history.scrollRestoration = "manual";
    let now = readRoute();
    let home = 0;
    const track = () => {
      if (!now) home = window.scrollY;
    };
    const on = () => {
      const next = readRoute();
      if (next === now) return;
      const from = now;
      now = next;
      // Home comes back where the reader left it. A run always opens at its top.
      swapPage(next, from, () => setId(next), next ? 0 : home);
    };
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("hashchange", on);
    return () => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("hashchange", on);
    };
  }, []);
  return [id, (next) => (location.hash = next ? `#/r/${next}` : "#/")];
}

const LINKS = [
  ["cook", "Watch one cook"],
  ["live", "On the grill"],
  ["how", "How"],
  ["stack", "Stack"],
] as const;

/** Which section of the home page is being read, for the menu. */
function useSection(home: boolean) {
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    if (!home) return setAt(null);
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => setAt((was) => (e.isIntersecting ? e.target.id : was === e.target.id ? null : was))),
      { rootMargin: "-45% 0px -50% 0px" },
    );
    LINKS.forEach(([id]) => {
      const el = document.getElementById(id);
      if (el) io.observe(el);
    });
    return () => io.disconnect();
  }, [home]);
  return at;
}

export default function App() {
  const { isAuthenticated, isLoading } = useSettledAuth();
  const { signIn, signOut, user } = useAuth();
  const [route, go] = useRoute();
  // Kept here so going back home finds the list ready and the card can take its place again.
  const list = useLiveQuery(api.roasts.list, {});
  const section = useSection(!route);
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
        <a href="#/" className="brand" onClick={() => (route ? go(null) : window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" }))} aria-label="Roast and Fix, home">
          <Flame /> <span className="w">Roast</span><i>&amp;</i><span className="w">Fix</span>
        </a>
        <div className="navlinks">
          {LINKS.map(([id, label]) => (
            <a key={id} href={`#${id}`} aria-current={section === id ? "true" : undefined} onClick={(e) => jump(e, id, go)}>{label}</a>
          ))}
          <a href="#/numbers" aria-current={route === NUMBERS ? "page" : undefined}>Numbers</a>
        </div>
        <div className="navauth">
          {isLoading && !user ? null : isAuthenticated || user ? (
            <>
              <span className="who">{user?.firstName ?? user?.email}</span>
              <button className="btn ghost sm" onClick={() => void signOut({ navigate: false }).finally(() => window.location.replace("/"))}>Sign out</button>
            </>
          ) : (
            <button className="btn ghost sm" onClick={() => signIn()}>Sign in</button>
          )}
        </div>
      </nav>

      <div id="main">
        {route === NUMBERS ? <NumbersPage /> : route ? <RoastView key={route} id={route} preview={list?.find((r) => r._id === route)} onBack={() => go(null)} /> : <Landing list={list} onOpen={go} />}
      </div>

      <footer className="foot">
        <div className="foot-row">
          <p>Built for Convex Build Break, Week 2. Roasts are jokes about code, never about people.</p>
          <nav aria-label="More">
            <a href="#/numbers">The numbers</a>
            <a href="https://github.com/himanshu748/roast-and-fix" target="_blank" rel="noreferrer"><GitHubIcon /> Source on GitHub</a>
          </nav>
        </div>
        <div className="wordmark" aria-hidden="true">Roast<i>&amp;</i>Fix</div>
      </footer>
    </div>
  );
}

function jump(e: React.MouseEvent, id: string, go: (r: null) => void) {
  e.preventDefault();
  const away = location.hash.startsWith("#/");
  if (away) go(null);
  setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() || away ? "auto" : "smooth" }), away ? 60 : 0);
}

type Open = (id: Id<"roasts">, from?: Element) => void;

function Landing({ list, onOpen: go }: { list: Row[] | undefined; onOpen: (id: Id<"roasts">) => void }) {
  const onOpen: Open = (id, from) => {
    if (from) press(from);
    go(id);
  };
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
      <Hero list={list} onOpen={onOpen}>
        {list === undefined ? <div className="real skel" aria-hidden="true" /> : featured ? <RealRun key={featured._id} row={featured} onOpen={onOpen} /> : null}
      </Hero>
      <Marquee items={ticker} label="Latest roasts" />

      <section id="cook" className="cook">
        <div className="cook-copy">
          <Reveal as="p" className="eyebrow">01 · Watch one cook</Reveal>
          <Reveal as="div">
            <h2 className="h2 lit">The report is <em>designed by the agent</em>, live.</h2>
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

      <Section id="how" eyebrow="03 · How it works" title={<>Four steps. <em>One real fix.</em></>}>
        <ol className="chapters">
          {STEPS.map(([t, d], i) => (
            <Reveal as="li" key={t} delay={i * 60}>
              <span className="n">{String(i + 1).padStart(2, "0")}</span>
              <div>
                <h3>{t}</h3>
                <p>{d}</p>
              </div>
              <StepArt step={i} />
            </Reveal>
          ))}
        </ol>
      </Section>

      <Section id="stack" eyebrow="04 · The stack" title={<>Six tools, <em>each doing real work.</em></>}>
        <ul className="stack">
          {STACK.map(([k, v], i) => (
            <Reveal as="li" key={k} delay={i * 40}>
              <span className="k">{k}</span>
              <p>{v}{k === "Sentry" && <> <a href="#/numbers">See what it caught</a></>}</p>
            </Reveal>
          ))}
        </ul>
      </Section>

      <section className="cta">
        <Reveal as="p" className="eyebrow">05 · Your turn</Reveal>
        <button className="cta-big" onClick={() => {
          window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
          setTimeout(() => document.querySelector<HTMLInputElement>(".field input")?.focus({ preventScroll: true }), 600);
        }}>
          <span>Roast</span> <em>mine.</em>
        </button>
        <p className="body">Got a repo you're secretly proud of? Let's see if it survives.</p>
      </section>
    </main>
  );
}

const tone = (s?: number) => (typeof s !== "number" ? "idle" : s >= 75 ? "good" : s >= 45 ? "warn" : "fire");

const firstSentence = (s: string) => s.replace(/`/g, "").match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? s;

/** A finished run, on the first screen: read the roast, watch the fix cross the code, open the rest. */
function RealRun({ row, onOpen }: { row: Row; onOpen: Open }) {
  const r = useLiveQuery(api.roasts.get, { id: row._id });
  const rows = useMemo(() => (r?.fixDiff ? excerpt(diffRows(r.fixDiff), 9) : []), [r?.fixDiff]);
  const story = r ? proofStory(r) : null;
  const result = row.proved
    ? "Broken before. Works now."
    : story?.before && story.after
      ? <>Tests: {story.before.label} before, {story.after.label} after</>
      : row.mergeable
        ? "Fix passed review"
        : "Finished run";
  if (!r) return <div className="real skel" aria-hidden="true" />;
  return (
    <section className="real" aria-label={`A real run on ${repoName(row.repoUrl)}`} data-run={row._id}>
      <header>
        <ScoreRing score={row.score} size={52} />
        <div>
          <p className="real-tag">Real run</p>
          <h2 data-part="repo">{repoName(row.repoUrl)}</h2>
        </div>
      </header>
      {r.roastText && <p className="real-quote">{firstSentence(r.roastText)}</p>}
      {rows.length > 0 && <Burn rows={rows} loop />}
      <footer>
        <p className={story?.good ? "ok" : ""}>{result}</p>
        <button type="button" className="btn ghost sm" onClick={(e) => onOpen(row._id, e.currentTarget)}>Open this run</button>
      </footer>
    </section>
  );
}

function Hero({ list, onOpen, children }: { list: Row[] | undefined; onOpen: Open; children: ReactNode }) {
  const { isAuthenticated } = useConvexAuth();
  const { signIn, user, getAccessToken } = useAuth();
  const start = useMutation(api.roasts.start);
  const signedIn = isAuthenticated || Boolean(user);
  const [url, setUrl] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const repo = normalizeRepo(url);
  const before = repo ? list?.find((r) => r.repoUrl.toLowerCase() === repo.toLowerCase() && typeof r.score === "number") : undefined;

  // "/" jumps to the box, as on GitHub.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea")) return;
      e.preventDefault();
      field.current?.focus();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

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
    if (!repo) {
      setErr(url.trim() ? "That doesn't look like a GitHub repo. Try owner/repo." : "Paste a GitHub repo first, like expressjs/cors.");
      field.current?.focus();
      return;
    }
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
      <div className={children ? "hero-inner" : "hero-inner solo"}>
        <div className="hero-head">
        <p className="badge"><i className="dot" /> Convex Build Break · Week 2</p>
        <h1 className="h1">
          <span className="line"><span className="word">Your</span> <span className="word serif">repo,</span></span>
          <span className="line"><span className="word ember">roasted.</span></span>
          <span className="line"><span className="word serif">Then</span> <span className="word"><span className="fi">f</span>ixed.</span></span>
        </h1>
        </div>
        <div className="hero-foot">
          <p className="lede">
            Paste a public GitHub repo. An agent runs it in a sandbox, roasts it and ships one real fix that
            review agents check before it merges.
          </p>
          <div className="hero-form">
            <form className={err ? "omni bad" : repo ? "omni good" : "omni"} onSubmit={submit} noValidate>
              <label className="field">
                <GitHubIcon />
                <input
                  ref={field}
                  value={url}
                  onChange={(e) => (setUrl(e.target.value), setErr(null))}
                  placeholder="github.com/owner/repo"
                  aria-label="GitHub repo URL"
                  aria-invalid={Boolean(err)}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                />
                <svg className="ok-mark" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
              </label>
              <button className="btn fire" disabled={busy}>
                {busy ? "Lighting…" : signedIn ? "Roast it" : "Sign in & roast"}
              </button>
            </form>
            {err && <p className="err" role="alert">{err}</p>}
            {before && (
              <p className="had">
                Already roasted, it scored <b className={`tone-${tone(before.score)}`}>{before.score}</b>.{" "}
                <button type="button" className="link" onClick={() => onOpen(before._id)}>See that run</button>
              </p>
            )}
            <div className="opts">
              <div className={lang === "hi" ? "seg two" : "seg"} role="radiogroup" aria-label="Roast language">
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
                  <button key={s} type="button" className="chip" onClick={() => (setUrl(`https://github.com/${s}`), setErr(null))}>
                    {s}
                  </button>
                ))}
              </span>
            </div>
          </div>
        </div>
        {children && <div className="hero-run">{children}</div>}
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
  testsHeld?: boolean;
  proved?: boolean;
};
export type Preview = Row;

function Numbers({ list: rows }: { list: Row[] | undefined }) {
  const list = rows ?? [];
  const served = list.filter((r) => r.status === "done");
  const scored = list.filter((r) => typeof r.score === "number");
  const avg = scored.length ? Math.round(scored.reduce((a, r) => a + (r.score ?? 0), 0) / scored.length) : null;
  const items: [number | null, string][] = [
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

const FIRST = 8;

function Feed({ list, onOpen }: { list: Row[] | undefined; onOpen: Open }) {
  const [all, setAll] = useState(() => sessionStorage.getItem("raf:all") === "1");
  if (list === undefined) return <div className="feed">{[0, 1, 2, 3].map((i) => <div key={i} className="card skel" />)}</div>;
  if (!list.length) return <p className="empty">The grill is cold. Be the first to roast a repo.</p>;
  const shown = all ? list : list.slice(0, FIRST);
  return (
    <>
      <div className="feed">
        {shown.map((r, i) => (
          <Reveal key={r._id} delay={(i % FIRST) * 45}>
            <button className={`card tone-${tone(r.score)}`} data-run={r._id} onClick={(e) => onOpen(r._id, e.currentTarget)} onPointerMove={glow}>
              <div className="card-top">
                <ScoreRing score={r.score} size={46} />
                <StatusPill status={r.status} />
              </div>
              <b className="repo" data-part="repo">{repoName(r.repoUrl)}</b>
              <p className="verdict"><span data-part="verdict">{r.verdict ?? r.step}</span></p>
              <span className="meta">
                {r.userName} · {timeAgo(r._creationTime)}
                {r.lang === "hi" ? " · हिन्दी" : ""}
              </span>
              {(r.proved || r.testsHeld || r.mergeable) && (
                <span className="won">{r.proved ? "Fix proved" : r.testsHeld ? "Tests still pass" : "Fix passed review"}</span>
              )}
            </button>
          </Reveal>
        ))}
      </div>
      {!all && list.length > FIRST && (
        <button type="button" className="btn ghost more" onClick={() => (sessionStorage.setItem("raf:all", "1"), setAll(true))}>
          Show all {list.length} roasts
        </button>
      )}
    </>
  );
}

/** The card's warm light follows the pointer. */
function glow(e: React.PointerEvent<HTMLElement>) {
  const b = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--gx", `${e.clientX - b.left}px`);
  e.currentTarget.style.setProperty("--gy", `${e.clientY - b.top}px`);
}
