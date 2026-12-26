import type { proofStory } from "./runEvidence";

type Story = NonNullable<ReturnType<typeof proofStory>>;

/** What the repo's own tests, and the agent's check, said before the fix and after it. */
export function ProofPanel({ story, check }: { story: Story; check?: { runtime: string; code: string } }) {
  const { before, after } = story;
  return (
    <section className="panel proof" aria-labelledby="proof-heading">
      <h2 className="act" id="proof-heading">{after || check ? "Did it work?" : "Tests"}</h2>
      <p className={story.good ? "proof-head ok" : "proof-head"}>{story.headline}</p>
      {check && (
        <>
          <Row what="The agent's own check" before={{ label: "Failed", ok: false }} after={{ label: "Passed", ok: true }} />
          <details className="fold">
            <summary>See the check it wrote</summary>
            <pre className="diff" tabIndex={0} aria-label="The agent's check"><code>{check.code}</code></pre>
          </details>
        </>
      )}
      {before && <Row what={<code>{story.command}</code>} before={before} after={after} />}
      {story.note && <p className="muted">{story.note}</p>}
      {story.refused.map((why, i) => (
        <p className="muted refused" key={i}>
          <b>Fix {i + 1} refused:</b> {why}.
        </p>
      ))}
    </section>
  );
}

type Side = { label: string; ok: boolean };
function Row({ what, before, after }: { what: React.ReactNode; before: Side; after: Side | null }) {
  return (
    <div className="proof-row">
      <span className="proof-what">{what}</span>
      <Cell when="Before" side={before} />
      {after && <i className="proof-arrow" aria-hidden="true">→</i>}
      {after && <Cell when="After" side={after} />}
    </div>
  );
}

function Cell({ when, side }: { when: string; side: Side }) {
  return (
    <span className={side.ok ? "proof-cell ok" : "proof-cell bad"}>
      <small>{when} the fix</small>
      <b>{side.label}</b>
    </span>
  );
}
