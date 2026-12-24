import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runReceipt } from "../src/runEvidence.ts";
import { RunReceiptPanel } from "../src/RunReceiptPanel.tsx";

const base = { repoUrl: "https://github.com/example/example", status: "done", log: [{ at: 1000, msg: "Roast queued" }, { at: 2400, msg: "Designing your report" }], roastText: "Text roast" };
const render = (run: Parameters<typeof runReceipt>[0]) => renderToStaticMarkup(createElement(RunReceiptPanel, { receipt: runReceipt(run), onDownload: () => undefined }));

test("a terminal run's missing artifacts remain clearly labeled in actual panel markup", () => {
  const markup = render({ ...base, fixDiff: "diff", reportDone: false });
  assert.match(markup, /Report started; completion not recorded/);
  assert.match(markup, /No audio recorded yet/);
  assert.match(markup, /submission to Entire was not confirmed/);
  assert.match(markup, /1\.4 s · 2 events/);
  assert.match(markup, /Retained events, not total runtime/);
  assert.match(markup, /Download JSON receipt/);
});
test("an Entire result is presented as recorded mergeability but never a completed merge", () => {
  const markup = render({ ...base, trailNumber: 1, mergeable: true, report: "generated", reportDone: true, audioUrl: "https://example.com/audio.wav" });
  assert.match(markup, /Generated report recorded as complete/);
  assert.match(markup, /Audio available/);
  assert.match(markup, /A completed merge is not confirmed/);
});
