import { useState } from "react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../convex/_generated/api";
import { useLiveQuery } from "./live";
import { Section } from "./ui";
import { Reveal } from "./motion";

type Data = FunctionReturnType<typeof api.numbers.get>;
type Side = Data["report"]["now"];
type Dot = Side["dots"][number];
type Spread = Side["firstWord"];

export const secs = (ms: number) => {
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
};
const short = (model: string) => (/lite/.test(model) ? "Flash-Lite" : /flash/.test(model) ? "Flash" : model || "no model");

/** Two of the same measure, old and new. The gap is the point, so it gets the large type. */
function Versus({ label, before, now }: { label: string; before: string; now: string }) {
  return (
    <div className="versus">
      <dt>{label}</dt>
      <dd>
        <span className="was">was {before}</span>
        <b><span className="sr">Now: </span>{now}</b>
      </dd>
    </div>
  );
}

const TICKS = [1, 2, 5, 10, 20, 50, 100, 200];

/** Every probe as a dot on one time axis. The axis is logarithmic, because a bad wait is 50 times a good one. */
function Waits({ before, now }: { before: Side; now: Side }) {
  const [on, setOn] = useState<{ dot: Dot; arm: "before" | "now"; x: number } | null>(null);
  const all = [...before.dots, ...now.dots].map((d) => Math.max(0.5, d.ms / 1000));
  const lo = Math.min(1, ...all) * 0.85;
  const hi = Math.max(10, ...all) * 1.15;
  const x = (ms: number) => ((Math.log(Math.max(0.5, ms / 1000)) - Math.log(lo)) / (Math.log(hi) - Math.log(lo))) * 100;
  const row = (arm: "before" | "now", side: Side, name: string, how: string) => (
    <div className={`waits-row ${arm}`}>
      <p className="waits-name"><b>{name}</b> {how}</p>
      <div className="waits-lane" role="list" aria-label={`${name}, seconds until the first word`}>
        {side.firstWord && side.firstWord.n > 2 && <i className="waits-mid" style={{ left: `${x(side.firstWord.median)}%` }}><span>median</span></i>}
        {side.dots.map((d) => {
          const show = () => setOn({ dot: d, arm, x: x(d.ms) });
          return (
            <button
              key={`${d.round}${d.trace ?? ""}`}
              type="button"
              role="listitem"
              className="dot-hit"
              style={{ left: `${x(d.ms)}%`, top: `${22 + ((d.round * 37) % 57)}%` }}
              aria-label={`Round ${d.round}: ${secs(d.ms)}, ${short(d.model)}`}
              onPointerEnter={show}
              onFocus={show}
              onClick={show}
            />
          );
        })}
        {on?.arm === arm && (
          <div className="waits-tip" role="status" style={{ left: `clamp(92px, ${on.x}%, calc(100% - 92px))` }}>
            <b>{secs(on.dot.ms)}</b> to the first word
            <span>Round {on.dot.round} · {short(on.dot.model)}{on.dot.asked > 1 ? " · second model asked" : ""}</span>
            {on.dot.trace && <span>Sentry trace {on.dot.trace.slice(0, 8)}</span>}
          </div>
        )}
      </div>
    </div>
  );
  return (
    <figure className="waits" onPointerLeave={() => setOn(null)}>
      {row("before", before, "Before", "ask one model and wait")}
      {row("now", now, "Now", "ask a second after 6 silent seconds")}
      <div className="waits-axis" aria-hidden="true">
        {TICKS.filter((t) => t > lo && t < hi).map((t) => <span key={t} style={{ left: `${x(t * 1000)}%` }}>{t}s</span>)}
      </div>
    </figure>
  );
}

function Rows({ data }: { data: Data }) {
  const rounds = [...new Set([...data.report.before.dots, ...data.report.now.dots].map((d) => d.round))].sort((a, b) => a - b);
  const cell = (side: Side, n: number) => {
    const d = side.dots.find((p) => p.round === n);
    return d ? <>{secs(d.ms)} <small>{short(d.model)}{d.trace ? ` · ${d.trace.slice(0, 8)}` : ""}</small></> : "failed";
  };
  return (
    <details className="fold numbers-table">
      <summary>Every round as a table</summary>
      <div className="scroll">
        <table>
          <thead><tr><th>Round</th><th>Before</th><th>Now</th></tr></thead>
          <tbody>{rounds.map((n) => <tr key={n}><td>{n}</td><td>{cell(data.report.before, n)}</td><td>{cell(data.report.now, n)}</td></tr>)}</tbody>
        </table>
      </div>
    </details>
  );
}

const p = (s: Spread, k: "median" | "worst") => (s ? secs(s[k]) : "…");
const per = (total: number, n: number) => (n ? (total / n).toFixed(1) : "…");

export default function NumbersPage() {
  const data = useLiveQuery(api.numbers.get, {});
  if (!data) return <main className="numbers-page"><p className="body">Fetching the numbers…</p></main>;
  const { report, without, agent, runs } = data;
  const rounds = Math.min(report.before.tried, report.now.tried);
  const slower = report.now.dots.filter((d) => d.ms > (report.before.dots.find((b) => b.round === d.round)?.ms ?? Infinity)).length;
  const ok = (s: { tried: number; failed: number }) => s.tried - s.failed;
  return (
    <main className="numbers-page">
      <header className="numbers-head">
        <Reveal as="p" className="eyebrow">The numbers</Reveal>
        <h1 className="h2 lit">How long do you wait, <em>really?</em></h1>
        <p className="body">
          Sentry showed the report sitting silent for over two minutes. This page checks the fix the slow way: the same
          report, asked for the old way and the new way, one right after the other. Every dot is a real call to Gemini
          with a Sentry trace behind it.
        </p>
      </header>

      <section aria-labelledby="wait-h" className="panel numbers-panel">
        <h2 id="wait-h">Seconds until the first word <span className="muted">{rounds} rounds each</span></h2>
        {rounds ? (
          <>
            <dl className="versus-row">
              <Versus label="Half of them within" before={p(report.before.firstWord, "median")} now={p(report.now.firstWord, "median")} />
              <Versus label="Slowest" before={p(report.before.firstWord, "worst")} now={p(report.now.firstWord, "worst")} />
              <Versus label="Whole report, median" before={p(report.before.done, "median")} now={p(report.now.done, "median")} />
              <Versus label="Failed" before={`${report.before.failed} of ${report.before.tried}`} now={`${report.now.failed} of ${report.now.tried}`} />
            </dl>
            <Waits before={report.before} now={report.now} />
            <Rows data={data} />
            <p className="muted numbers-note">
              The new way is not always faster: in {slower} of these {rounds} rounds the old way got there first. A second model
              was asked in {report.now.second} of {report.now.tried}, which costs one more request. The {report.now.failed === 1 ? "one that failed is" : `${report.now.failed} that failed include`} round
              3, half a report, and that bug is fixed since.
            </p>
            <p className="muted numbers-note">
              This was meant to run longer. After these {rounds} rounds the experiment had used up Flash's free quota for the day,
              so both sides could only ask Flash-Lite. {without.now.tried} more rounds ran like that and they are left out above, because
              they can't test a silent Flash. As a check they come out even: median {p(without.before.firstWord, "median")} before
              and {p(without.now.firstWord, "median")} now, with {without.before.failed} and {without.now.failed} failed.
            </p>
          </>
        ) : (
          <p className="body">The first round is running. This page fills in by itself.</p>
        )}
      </section>

      <section aria-labelledby="caught-h" className="panel numbers-panel">
        <h2 id="caught-h">What the experiment caught</h2>
        <p className="body">
          In round 3 Flash said nothing, Flash-Lite took over and
          broke off in the middle of a word, and nobody was left to ask, so the new code served half a report. Sentry
          had it as one red span: trace e18e76d1. Now a model that breaks off can be asked again, and what you already
          see stays on screen until the new text has caught up. Rounds 6 to {rounds} ran with that fix in.
        </p>
        <video className="walk" controls preload="none" playsInline poster="/walkthrough.jpg" src="/walkthrough.mp4" aria-label="A 90 second walkthrough of this bug, from the Sentry trace to the test. No speech, captions on screen." />
      </section>

      <section aria-labelledby="turn-h" className="panel numbers-panel">
        <h2 id="turn-h">Paying for the same words twice</h2>
        <p className="muted">
          The agent used to read one file a turn and sometimes asked for one it had been shown, and every turn sends the
          whole conversation again. Now it reads files together and a file it has seen isn't on offer. Same small repo,
          same model, {Math.min(agent.before.tried, agent.now.tried)} round{Math.min(agent.before.tried, agent.now.tried) === 1 ? "" : "s"}.
        </p>
        <dl className="versus-row">
          <Versus label="Repeat reads, all rounds" before={String(agent.before.repeats)} now={String(agent.now.repeats)} />
          <Versus label="Model turns per roast" before={per(agent.before.turns, ok(agent.before))} now={per(agent.now.turns, ok(agent.now))} />
          <Versus label="Tokens per roast, median" before={agent.before.tokens.toLocaleString("en")} now={agent.now.tokens.toLocaleString("en")} />
          <Versus label="Failed" before={`${agent.before.failed} of ${agent.before.tried}`} now={`${agent.now.failed} of ${agent.now.tried}`} />
        </dl>
      </section>

      <Section eyebrow="Real roasts" title={<>What the app <em>has done so far.</em></>}>
        <dl className="numbers wide">
          <div><dt>runs</dt><dd>{runs.total}</dd></div>
          <div><dt>of them failed</dt><dd>{runs.failed}</dd></div>
          <div><dt>fixes made</dt><dd>{runs.fixed}</dd></div>
          <div><dt>fixes it refused</dt><dd>{runs.refused}</dd></div>
          <div><dt>fixes proved broken, then working</dt><dd>{runs.proved}</dd></div>
        </dl>
      </Section>

      <Section eyebrow="Check it yourself" title={<>One command, <em>no keys.</em></>}>
        <div className="again">
          <pre><code>git clone https://github.com/himanshu748/roast-and-fix{"\n"}cd roast-and-fix && npm install{"\n"}npm run bench</code></pre>
          <p className="body">
            It plays the same 30 made-up schedules, faults included, to the old loops and the new one. The version before
            this one lost the start of the report in 6 of the 30. This one loses none.
          </p>
        </div>
      </Section>
    </main>
  );
}
