import { useEffect, useMemo, useRef, useState } from "react";
import { reducedMotion } from "./motion";
import { pairRows, type Row } from "./diff";

const OLD = 0;
const NEW = 100;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const wait = (ms: number) => ({ to: null, ms }) as const;
/** Old code, fire crosses, fixed code. The loop starts on the old code, goes back and does it again. */
const ONCE = [wait(300), { to: OLD, ms: 700 }, wait(700), { to: NEW, ms: 2200 }] as const;
const LOOP = [wait(1600), { to: NEW, ms: 2400 }, wait(4200), { to: OLD, ms: 1100 }] as const;

/**
 * The code before and after the fix, one on top of the other, with a line of fire between them.
 * It crosses by itself when it comes on screen, and the reader can drag it either way.
 */
export function Burn({ rows, loop = false }: { rows: Row[]; loop?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [mine, setMine] = useState(false);

  const place = (v: number) => {
    root.current?.style.setProperty("--x", `${v}%`);
    const at = v <= OLD ? "old" : v >= NEW ? "new" : null;
    if (at) root.current?.setAttribute("data-at", at);
    else root.current?.removeAttribute("data-at");
    if (input.current) input.current.value = String(v);
  };

  useEffect(() => {
    const el = root.current;
    if (!el || mine) return;
    if (reducedMotion()) return place(NEW);
    let raf = 0;
    let step = 0;
    let began = 0;
    // Off screen both versions show, half each, for readers that never scroll here.
    let at = loop ? OLD : 50;
    let from = at;
    let seen = false;
    const plan = loop ? LOOP : ONCE;
    const tick = (now: number) => {
      const s = plan[step];
      began ||= now;
      const k = Math.min(1, (now - began) / s.ms);
      if (s.to !== null) place((at = from + (s.to - from) * ease(k)));
      if (k === 1) {
        from = at;
        began = now;
        step++;
        if (step === plan.length) {
          if (!loop) return;
          step = 0;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    place(at);
    const io = new IntersectionObserver(
      ([e]) => {
        cancelAnimationFrame(raf);
        if (!e.isIntersecting) return;
        // Coming back on screen carries on from where it stopped instead of jumping ahead.
        if (step < plan.length) raf = requestAnimationFrame((t) => ((began = seen && plan[step].to === null ? t : 0), (from = at), (seen = true), tick(t)));
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
    };
  }, [mine, loop, rows]);

  return (
    <div className="burn" ref={root} data-at="old">
      <Layer rows={rows} side="old" />
      <Layer rows={rows} side="new" />
      <div className="burn-edge" aria-hidden="true"><i /><b /></div>
      <span className="burn-tag old" aria-hidden="true">Before</span>
      <span className="burn-tag new" aria-hidden="true">After</span>
      <input
        ref={input}
        type="range"
        min={OLD}
        max={NEW}
        step={1}
        defaultValue={OLD}
        aria-label="Compare the code before and after the fix"
        onPointerDown={() => setMine(true)}
        onKeyDown={() => setMine(true)}
        onInput={(e) => place(Number(e.currentTarget.value))}
      />
    </div>
  );
}

/** Both layers hold the text of both versions, so the lines stay level, and each shows only its own. */
function Layer({ rows, side }: { rows: Row[]; side: "old" | "new" }) {
  const pairs = useMemo(() => pairRows(rows), [rows]);
  return (
    <pre className={`burn-code ${side}`} aria-hidden="true">
      {pairs.map((p, i) => {
        const [mine, other] = side === "old" ? [p.old, p.next] : [p.next, p.old];
        return (
          <span key={i} className={p.same ? "ctx" : mine === undefined ? "blank" : "changed"}>
            <code>{mine || " "}</code>
            {!p.same && other !== undefined && <code className="other">{other || " "}</code>}
          </span>
        );
      })}
    </pre>
  );
}
