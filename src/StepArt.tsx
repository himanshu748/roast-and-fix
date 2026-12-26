/** Small moving pictures beside the five steps. Decoration only: the words next to them say it all. */
export function StepArt({ step }: { step: number }) {
  return (
    <div className={`art art-${step}`} aria-hidden="true">
      {[
        <>
          <p><b>$</b> git clone</p>
          <p><b>$</b> npm install</p>
          <p><b>$</b> npm test</p>
        </>,
        <span className="art-quote">
          {["This", "package", "is", "three", "lines", "in", "a", "trench", "coat."].map((w, i) => (
            <i key={i} style={{ animationDelay: `${i * 0.16}s` }}>{w} </i>
          ))}
        </span>,
        <>
          <span className="blk ring-blk" />
          <span className="blk wide" />
          <span className="blk" />
          <span className="blk" />
          <span className="blk" />
        </>,
        Array.from({ length: 26 }, (_, i) => <i key={i} style={{ animationDelay: `${-((i * 137) % 900)}ms` }} />),
        <>
          <code className="d">a.localeCompare(b)</code>
          <code className="a">a &lt; b ? -1 : 1</code>
          <span className="tick-ok">tests pass</span>
        </>,
      ][step]}
    </div>
  );
}
