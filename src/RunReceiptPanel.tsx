import type { runReceipt } from "./runEvidence";

type Receipt = ReturnType<typeof runReceipt>;
export function RunReceiptPanel({ receipt, onDownload }: { receipt: Receipt; onDownload: () => void }) {
  const timing = receipt.timing;
  return (
    <section className="panel receipt-panel" aria-labelledby="receipt-heading">
      <h3 id="receipt-heading">Run receipt</h3>
      <p className="muted">What this run actually recorded. You can save it without rerunning the agent.</p>
      <button type="button" className="btn ghost sm" onClick={onDownload}>Download JSON receipt</button>
      <details className="fold">
        <summary>What's in it</summary>
      <dl>
        {receipt.stages.map(({ name, note }) => <div key={name}><dt>{name}</dt><dd>{note}</dd></div>)}
        {receipt.tests?.beforeFix && (
          <div>
            <dt>Tests</dt>
            <dd>{receipt.tests.afterFix ? "Ran before and after the fix. Both results are recorded." : "Ran once, before any change."}</dd>
          </div>
        )}
        {receipt.report && (
          <div>
            <dt>Report</dt>
            <dd>
              First word after {(receipt.report.firstWordMs / 1000).toFixed(1)} s, finished in {(receipt.report.reportMs / 1000).toFixed(1)} s
              {receipt.report.asked > 1 ? ", with a second model asked" : ""}
            </dd>
          </div>
        )}
        {receipt.traces && (
          <div>
            <dt>Sentry</dt>
            <dd>{[receipt.traces.roast && `roast ${receipt.traces.roast.slice(0, 8)}`, receipt.traces.report && `report ${receipt.traces.report.slice(0, 8)}`].filter(Boolean).join(" · ")}</dd>
          </div>
        )}
        <div>
          <dt>Recorded log span</dt>
          <dd>
            {timing.recordedSpanMs === null
              ? "Unavailable"
              : `${(timing.recordedSpanMs / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s · ${timing.recordedEvents} events`}
            <br /><small>Retained events, not total runtime.</small>
          </dd>
        </div>
      </dl>
      </details>
    </section>
  );
}
