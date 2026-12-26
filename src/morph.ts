import { flushSync } from "react-dom";
import { reducedMotion } from "./motion";

/** The parts of a run that travel between a card on the home page and the run's own page. */
const PARTS = ["ring", "repo", "verdict"];

const mark = (root: Element | null | undefined, on: boolean) =>
  PARTS.forEach((p) => root?.querySelector<HTMLElement>(`[data-part="${p}"]`)?.style.setProperty("view-transition-name", on ? `run-${p}` : "none"));

const visible = (el: Element | null) => {
  const b = el?.getBoundingClientRect();
  return b && b.bottom > 80 && b.top < innerHeight ? el : null;
};

let pressed: Element | null = null;
/** Remembers which card was pressed, because the same run can be on the page more than once. */
export const press = (el: Element) => void (pressed = el.closest("[data-run]"));

/**
 * Swaps the page. Where the browser has view transitions, the pressed card's score, name and
 * verdict grow into the run's header, and shrink back into the card on the way home.
 */
export function swapPage(to: string | null, from: string | null, swap: () => void, scrollY: number) {
  const apply = () => {
    flushSync(swap);
    window.scrollTo({ top: scrollY, behavior: "instant" });
  };
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void>; ready: Promise<void> } };
  if (!doc.startViewTransition || reducedMotion()) return apply();
  const out = to ? visible(pressed ?? document.querySelector(`.feed [data-run="${to}"]`)) : null;
  let back: Element | null = null;
  pressed = null;
  mark(out, true);
  const t = doc.startViewTransition(() => {
    mark(out, false);
    apply();
    if (from && !to) mark((back = visible(document.querySelector(`.feed [data-run="${from}"]`))), true);
  });
  t.ready.catch(() => {});
  t.finished.catch(() => {}).finally(() => mark(back, false));
}
