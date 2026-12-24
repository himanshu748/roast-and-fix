// Describe observed run artifacts, not guessed successes. The report/voice
// action can finish after the main pipeline moves to "done".
type Gate = { key: string; type: string; status: string; outcome?: string; findings?: number };
type Run = {
  repoUrl: string;
  status: string;
  log: { at: number; msg: string }[];
  roastText?: string;
  report?: string;
  reportDone?: boolean;
  audioUrl?: string | null;
  score?: number;
  model?: string;
  tokens?: { input: number; output: number };
  fixDiff?: string;
  fixPath?: string;
  trailNumber?: number;
  trailUrl?: string;
  mergeable?: boolean;
  gates?: Gate[];
};

export type StageState = "todo" | "now" | "done" | "bad" | "skipped" | "unknown";
type Stage = { name: string; state: StageState; note: string };
type Review = { state: StageState; note: string; changeRecorded: boolean; mergeability: boolean | null };
const recorded = (s?: string | null) => Boolean(s?.trim());
const terminal = (r: Run) => r.status === "done" || r.status === "failed";

export function entireReview(r: Run): Review {
  const changeRecorded = typeof r.trailNumber === "number" || recorded(r.trailUrl);
  const mergeability = changeRecorded && typeof r.mergeable === "boolean" ? r.mergeable : null;
  const result = (state: StageState, note: string): Review => ({ state, note, changeRecorded, mergeability });
  if (changeRecorded) {
    if (mergeability === true) return result("done", "Entire reported the change mergeable. A completed merge is not confirmed.");
    if (r.status === "reviewing") return result("now", "Entire change opened; awaiting review results.");
    if (mergeability === false) return result("unknown", "Entire did not report the change mergeable. Check the recorded gates.");
    return result("unknown", "Entire change opened; no mergeability result was recorded.");
  }
  if (recorded(r.fixDiff)) {
    if (terminal(r)) return result("unknown", "A diff was recorded, but submission to Entire was not confirmed.");
    return result("now", "A diff was recorded; no Entire change yet.");
  }
  if (r.status === "done") return result("skipped", "No fix diff was recorded.");
  if (r.status === "failed") return result("unknown", "The run failed before an Entire change was confirmed.");
  return result("todo", "Waiting for a fix diff.");
}

export function evidenceStages(r: Run): Stage[] {
  const saw = (message: string) => r.log.some((l) => l.msg === message);
  const stage = (name: string, state: StageState, note: string): Stage => ({ name, state, note });
  const checking = saw("Running the repo's own checks");
  const reading = saw("The agent is reading your code") || recorded(r.roastText);
  const reportStarted = saw("Designing your report") || recorded(r.report);
  const voiceStarted = saw("Recording the roast") || saw("Recording the roast in Hindi");
  const voiceFailed = saw("Voice failed, the text roast still stands");
  const sandbox = reading
    ? stage("Sandbox", "done", "Sandbox checks attempted; individual check success is not implied.")
    : checking || saw("Cloning the repo") || saw("Spinning up a Daytona sandbox")
      ? stage("Sandbox", terminal(r) ? "unknown" : "now", "Sandbox started; completion not recorded.")
      : stage("Sandbox", "todo", "No sandbox work recorded.");
  const roast = recorded(r.roastText)
    ? stage("Roast", "done", "Roast text recorded.")
    : reading
      ? stage("Roast", terminal(r) ? "unknown" : "now", "Agent started; roast text not recorded.")
      : stage("Roast", "todo", "No roast text recorded.");
  const report = r.reportDone === true
    ? recorded(r.report)
      ? stage("Report", "done", "Generated report recorded as complete.")
      : stage("Report", "bad", "Report generation ended without a generated report.")
    : reportStarted
      ? stage("Report", r.status === "failed" ? "unknown" : "now", "Report started; completion not recorded.")
      : stage("Report", "todo", "No report generation recorded yet.");
  const voice = recorded(r.audioUrl)
    ? stage("Voice", "done", "Audio available.")
    : voiceFailed
      ? stage("Voice", "bad", "Voice generation failed; text remains available.")
      : voiceStarted
        ? stage("Voice", r.status === "failed" ? "unknown" : "now", "Voice generation started; audio unavailable.")
        : stage("Voice", "todo", "No audio recorded yet.");
  const review = entireReview(r);
  return [sandbox, roast, report, voice, stage("Fix", review.state, review.note)];
}

export function runReceipt(r: Run) {
  const times = r.log.map((l) => l.at).filter(Number.isFinite);
  const firstRecordedAt = times.length ? Math.min(...times) : null;
  const lastRecordedAt = times.length ? Math.max(...times) : null;
  const review = entireReview(r);
  return {
    schema: "roast-and-fix.run-receipt.v1",
    repository: r.repoUrl,
    status: r.status,
    score: typeof r.score === "number" ? r.score : null,
    model: r.model ?? null,
    tokens: r.tokens ? { input: r.tokens.input, output: r.tokens.output } : null,
    timing: {
      firstRecordedAt,
      lastRecordedAt,
      recordedSpanMs: firstRecordedAt === null || lastRecordedAt === null ? null : lastRecordedAt - firstRecordedAt,
      recordedEvents: times.length,
      note: "Span of retained log timestamps; not a total runtime or a benchmark.",
    },
    stages: evidenceStages(r),
    artifacts: {
      textAvailable: recorded(r.roastText),
      generatedReportComplete: r.reportDone === true && recorded(r.report),
      audioAvailable: recorded(r.audioUrl),
      diffAvailable: recorded(r.fixDiff),
    },
    entire: {
      changeRecorded: review.changeRecorded,
      changeNumber: r.trailNumber ?? null,
      changeUrl: r.trailUrl ?? null,
      mergeability: review.mergeability,
      mergeConfirmed: null,
      note: review.note,
      gates: (r.gates ?? []).map(({ key, type, status, outcome, findings }) => ({
        key, type, status, outcome: outcome ?? null, findings: findings ?? null,
      })),
    },
  };
}


// Choose a stored scored roast for a no-sign-in walkthrough. Prefer an
// observed Entire result, then use an ordinary completed roast. Never start a run.
export function featuredRun<T extends { status: string; score?: number; mergeable?: boolean }>(rows: readonly T[]): T | undefined {
  const complete = (row: T) => row.status === "done" && typeof row.score === "number" && Number.isFinite(row.score);
  return rows.find(row => complete(row) && row.mergeable === true) ?? rows.find(complete);
}
