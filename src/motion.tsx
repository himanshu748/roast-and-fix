import { useEffect, useRef, useState, type ReactNode } from "react";

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Ember field behind the hero: sparks rise off a heat line and lean toward the pointer.
 * One 2D canvas, capped particle count, paused when off screen or in a background tab.
 */
export function Embers() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // One glowing dot, drawn once and stamped for every spark, so phones keep up.
    const spark = document.createElement("canvas");
    spark.width = spark.height = 64;
    const dot = spark.getContext("2d")!;
    const g = dot.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255, 205, 110, 1)");
    g.addColorStop(0.4, "rgba(255, 80, 20, 0.35)");
    g.addColorStop(1, "rgba(255, 60, 0, 0)");
    dot.fillStyle = g;
    dot.fillRect(0, 0, 64, 64);
    const still = reducedMotion();
    let w = 0, h = 0, dpr = 1, raf = 0, visible = true;
    const pointer = { x: -1, y: -1, heat: 0 };
    type P = { x: number; y: number; vx: number; vy: number; life: number; max: number; r: number };
    const ps: P[] = [];
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = (): P => {
      const near = pointer.heat > 0.05 && Math.random() < 0.35;
      return {
        x: near ? pointer.x + (Math.random() - 0.5) * 80 : Math.random() * w,
        y: near ? pointer.y + (Math.random() - 0.5) * 40 : h + 10,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -(0.4 + Math.random() * 1.3),
        life: 0,
        max: 140 + Math.random() * 220,
        r: 0.6 + Math.random() * 1.8,
      };
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (const p of ps) {
        const t = p.life / p.max;
        const a = Math.sin(Math.PI * t) * 0.9;
        const d = p.r * 12;
        ctx.globalAlpha = a;
        ctx.drawImage(spark, p.x - d / 2, p.y - d / 2, d, d);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!visible) return;
      const target = Math.min(140, Math.round((w * h) / 9000));
      while (ps.length < target) ps.push(spawn());
      pointer.heat *= 0.96;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.life++;
        if (pointer.heat > 0.05) {
          const dx = pointer.x - p.x, dy = pointer.y - p.y;
          const d = Math.hypot(dx, dy) + 30;
          p.vx += (dx / d) * 0.012 * pointer.heat;
        }
        p.vx += (Math.random() - 0.5) * 0.05;
        p.vx *= 0.98;
        p.x += p.vx;
        p.y += p.vy;
        if (p.life > p.max || p.y < -20) ps[i] = spawn();
      }
      draw();
    };
    resize();
    if (still) {
      for (let i = 0; i < 70; i++) ps.push({ ...spawn(), y: Math.random() * h, life: 60 });
      draw();
    } else {
      raf = requestAnimationFrame(tick);
    }
    const onMove = (e: PointerEvent) => {
      const b = canvas.getBoundingClientRect();
      pointer.x = e.clientX - b.left;
      pointer.y = e.clientY - b.top;
      pointer.heat = 1;
    };
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting && !document.hidden));
    io.observe(canvas);
    const onVis = () => (visible = !document.hidden);
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  return <canvas ref={ref} className="embers" aria-hidden="true" />;
}

/** Fades and lifts its children in the first time they scroll into view. */
export function Reveal({ children, as: Tag = "div", className = "", delay = 0 }: { children: ReactNode; as?: "div" | "li" | "section" | "p"; className?: string; delay?: number }) {
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reducedMotion() || !("IntersectionObserver" in window)) return setShown(true);
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const T = Tag as "div";
  return (
    <T ref={ref as React.RefObject<HTMLDivElement>} className={`reveal ${shown ? "in" : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </T>
  );
}

/** Counts up to a number once it is on screen. */
export function CountUp({ value }: { value: number | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  const [go, setGo] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setGo(true));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!go || value === null) return;
    if (reducedMotion()) return setN(value);
    const start = performance.now();
    const from = n;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - start) / 1100));
      setN(Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [go, value]);
  // Until it scrolls into view the real number is on the page, for readers that never scroll.
  return <span ref={ref}>{value === null ? "–" : go ? n : value}</span>;
}

/** An endless ticker. Pauses on hover and for reduced motion; the copy is aria-hidden. */
export function Marquee({ items, label }: { items: ReactNode[]; label: string }) {
  if (!items.length) return null;
  const row = (hidden: boolean) => (
    <ul className="marquee-row" aria-hidden={hidden || undefined}>
      {items.map((it, i) => <li key={i}>{it}</li>)}
    </ul>
  );
  return (
    <div className="marquee" aria-label={label}>
      <div className="marquee-track" style={{ ["--dur" as string]: `${Math.max(30, items.length * 7)}s` }}>
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}
