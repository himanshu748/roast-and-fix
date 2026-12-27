/** How many rounds each run of the live experiment was planned to have (server/probe.ts). */
export const ROUNDS = 25;
/**
 * Goes up when the code under test changes.
 * 1: Dec 27, stopped after five rounds. The third one caught a report that broke off and could not be written again.
 * 2: with that fixed, and with files read together. Stopped after 19 rounds, see FLASH_ROUNDS.
 */
export const VERSION = 2;
/**
 * The wait is about Flash going silent, so a round only tests it while Flash can be asked. In round 6 of
 * run 2 Flash answered 429 (Sentry trace ca6819f6): the experiment had used up its free quota for the day.
 * From there both sides could only ask Flash-Lite. Those rounds are kept, and counted apart.
 */
export const FLASH_ROUNDS: Record<number, number> = { 1: Infinity, 2: 5 };
/** Recorded before a report was marked whole or not. Sentry shows it ending in the middle of a word. */
const HALF = "e18e76d1";

type Row = { arm: "before" | "now"; version?: number; round: number; whole?: boolean; traceId?: string; error?: string };

/** An unfinished report is a failure, however quickly it began. */
export const failed = (r: Row) => !!r.error || r.whole === false || !!r.traceId?.startsWith(HALF);

/** Report rounds in the order they ran, numbered through both runs, split by whether Flash could be asked. A round with one side missing is left out. */
export function split<T extends Row>(rows: T[]): { flash: T[]; without: T[] } {
  const key = (r: Row) => `${r.version ?? 1}:${r.round}`;
  const has = (r: Row, arm: Row["arm"]) => rows.some((o) => o.arm === arm && key(o) === key(r));
  const paired = rows.filter((r) => has(r, "before") && has(r, "now"));
  const order = [...new Map(paired.map((r) => [key(r), r])).values()]
    .sort((a, b) => (a.version ?? 1) - (b.version ?? 1) || a.round - b.round)
    .map(key);
  const open = (r: Row) => r.round <= (FLASH_ROUNDS[r.version ?? 1] ?? 0);
  const numbered = (r: T) => ({ ...r, round: order.indexOf(key(r)) + 1 });
  return { flash: paired.filter(open).map(numbered), without: paired.filter((r) => !open(r)).map(numbered) };
}
