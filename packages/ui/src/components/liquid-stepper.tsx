import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { Info } from "lucide-react";
import { cn } from "../lib/utils";
import {
  FULL,
  JOIN_POINT,
  PILL_H,
  SPREAD,
  drawnLevel,
  jointBlend,
  jointGoal,
  nextHover,
  pointerStrength,
  silhouettePath,
  spreadAlpha,
  type Span,
} from "./liquid-geometry";

export type LiquidStep = {
  label: string;
  /** Finished items and the total; total 0 means nothing to do yet. */
  done: number;
  total: number;
  /** Work is running: a light runs over the pill (the liquid still follows the value). */
  active?: boolean;
  /** Count shown inside the pill on the right, e.g. "12 из 15" or "12". */
  value?: string;
  /** Shown under the pill, e.g. "сессий прочитано". */
  caption: string;
  /** Shown under the caption with an icon, e.g. why the step is waiting. */
  note?: string;
};

// One fill colour per stage; white labels stay above 4.5:1 on each.
const COLORS = ["#574DB8", "#365AA8", "#1F6F69"];
// Colour stops along a waist gradient (each stop is one step across the joint's spread).
const WAIST_STOPS = 16;
// Solid part of the fill stops this far before the wave front.
const FRONT_LEFT = 24;
// Long soft wave: period 96px, so one drift of a full period loops with no seam.
const WAVE_P = 96;
const AMP = 5;
const BACK_SHIFT = 7;
const DRIFT_Y = [-120, PILL_H + 120] as const;
// Springs: critically damped follow, no jump when the value changes mid-motion.
// Levels settle in about 2 s. Joints are stiffer (about 0.3 s to the connecting point, about 1 s to rest);
// their tolerance is 0.02 (of a unit or of a px), below what is visible.
const OMEGA = 2.4;
const OMEGA_JOINT = 9;
// Joints stop within 0.02 of their goal and slower than 0.5 per second: a last step that small is not visible.
const JOINT_TOL = 0.02;
const JOINT_VEL = 0.5;
const LEVEL_TOL = 1e-3;
// Per joint spring values: connect, bulge, lean (px), thick.
const JOINT_VALUES = 4;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

// Front edge x(y) and back edge: pure sines, periodic in y with period WAVE_P.
const frontX = (y: number) => AMP * Math.sin((2 * Math.PI * y) / WAVE_P);
const backX = (y: number) => BACK_SHIFT + AMP * Math.sin((2 * Math.PI * y) / WAVE_P + 2);

// Closed shape from the wave's left side to the wave; the left part is covered by the solid fill.
const edgePath = (x: (y: number) => number) => {
  let d = `M-${FRONT_LEFT},${DRIFT_Y[0]}`;
  for (let y = DRIFT_Y[0]; y <= DRIFT_Y[1]; y += 2) d += ` L${x(y).toFixed(2)},${y}`;
  return `${d} L-${FRONT_LEFT},${DRIFT_Y[1]} Z`;
};
const FRONT_D = edgePath(frontX);
const BACK_D = edgePath(backX);

// Light of an active step: each crest is nested shapes that share one curved leading edge, so the fade follows the
// curve. Built once at load; a stage paints the same shapes in its own tint. The layer moves by one period (260px).
const FLOW_P = 260;
const FLOW_W = 1560;
const FLOW_WIDTHS = [4, 11, 18, 25, 32, 39, 46, 53, 60];
// Nine stacked shapes: 1 - (1 - a)^9 is about 0.32 at the crest.
const FLOW_ALPHA = 0.0425;
const FLOW_CRESTS = [[90, 7, 0.4, 1], [205, 5.5, 2.6, 0.75]] as const;
const FLOW_TINTS = ["#a79cf5", "#86b0ff", "#5fe0c4"];
// Per stage, so white text keeps 4.5:1 on the brightest crest (the green and the blue are darker and go lower).
const FLOW_SCALE = [1, 0.92, 0.5];
const flowEdge = (x0: number, a: number, ph: number) => {
  const p: [number, number][] = [];
  for (let y = -4; y <= PILL_H + 4; y += 4)
    p.push([x0 + a * Math.sin((2 * Math.PI * y) / 88 + ph) + a * 0.45 * Math.sin((2 * Math.PI * y) / 47 + ph * 1.7), y]);
  return p;
};
const flowArea = (x0: number, a: number, ph: number, w: number) => {
  const f = flowEdge(x0, a, ph);
  const b = flowEdge(x0 - w, a * 0.6, ph - 0.5).reverse();
  return "M" + [...f, ...b].map((q) => `${q[0].toFixed(1)},${q[1]}`).join("L") + "Z";
};
const FLOW_SHAPES: { d: string; alpha: number }[] = [];
for (let k = 0; k < FLOW_W / FLOW_P; k++)
  for (const [x, a, ph, m] of FLOW_CRESTS)
    for (const w of FLOW_WIDTHS) FLOW_SHAPES.push({ d: flowArea(k * FLOW_P + x, a, ph, w * m), alpha: FLOW_ALPHA * m });

type Spring = { x: number; v: number };
type Geo = { w: number; spans: Span[] };

const mix = (a: string, b: string, t: number) => {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};

// Pills are HTML, so the labels stay sharp. One svg behind them draws the glass, the liquid and the outline
// as a single silhouette: joined pills share one path, so the waist has no seam and no double outline.
export function LiquidStepper({ steps, className }: { steps: LiquidStep[]; className?: string }) {
  const uid = useId().replace(/:/g, "");
  const n = steps.length;
  const targets = steps.map((s) => (s.total > 0 ? clamp01(s.done / s.total) : 0));
  const targetKey = targets.join(",");
  const root = useRef<HTMLDivElement | null>(null);
  const svg = useRef<SVGSVGElement | null>(null);
  const silClip = useRef<SVGPathElement | null>(null);
  const silFill = useRef<SVGPathElement | null>(null);
  const silLine = useRef<SVGPathElement | null>(null);
  const silHi = useRef<SVGPathElement | null>(null);
  const pillEls = useRef<(HTMLDivElement | null)[]>([]);
  const pillClips = useRef<(SVGRectElement | null)[]>([]);
  const liquids = useRef<(SVGGElement | null)[]>([]);
  const solids = useRef<(SVGRectElement | null)[]>([]);
  const covers = useRef<(SVGRectElement | null)[]>([]);
  const waists = useRef<(SVGRectElement | null)[]>([]);
  const waistGrads = useRef<(SVGLinearGradientElement | null)[]>([]);
  const waistStops = useRef<(SVGStopElement | null)[]>([]);
  // A level waits at 0 while its joint connects (first 0 -> value change of that step only).
  const holding = useRef<boolean[]>([]);
  const holdUsed = useRef<boolean[]>([]);
  const geo = useRef<Geo>({ w: 0, spans: [] });
  // Springs and goals: levels first (one per step), then JOINT_VALUES per joint.
  const goals = useRef<number[]>([]);
  const springs = useRef<Spring[]>([]);
  const levelsNow = useRef(targets);
  const hover = useRef<boolean[]>([]);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const frame = useRef<number | null>(null);
  const last = useRef(0);

  const jointIndex = (j: number, value: number) => n + j * JOINT_VALUES + value;

  // Writes every svg attribute from the springs. Called once per animation frame, and on layout changes.
  const draw = () => {
    const { spans } = geo.current;
    if (spans.length !== n) return;
    const sp = springs.current;
    const ks: number[] = [];
    const leans: number[] = [];
    const bulges: number[] = [];
    for (let j = 0; j < n - 1; j++) {
      const at = (v: number) => sp[jointIndex(j, v)]?.x ?? 0;
      ks.push(jointBlend({ connect: clamp01(at(0)), thick: clamp01(at(3)) }));
      bulges.push(clamp01(at(1)));
      leans.push(at(2));
    }
    const { d, top } = silhouettePath(spans, ks, leans, bulges);
    silClip.current?.setAttribute("d", d);
    silFill.current?.setAttribute("d", d);
    silLine.current?.setAttribute("d", d);
    silHi.current?.setAttribute("d", top);

    for (let i = 0; i < n; i++) {
      const s = spans[i]!;
      const x = clamp01(sp[i]?.x ?? 0);
      const X = s.l + x * (s.r - s.l);
      const liquid = liquids.current[i];
      liquid?.setAttribute("transform", `translate(${X.toFixed(2)} 0)`);
      liquid?.setAttribute("visibility", x > 0.002 ? "visible" : "hidden");
      const solid = solids.current[i];
      solid?.setAttribute("x", (s.l - X - 2).toFixed(2));
      // The solid part overlaps the wave by 4px: abutting edges would leave an antialiasing hairline.
      solid?.setAttribute("width", Math.max(0, X - FRONT_LEFT - s.l + 4).toFixed(2));
      const cover = covers.current[i];
      cover?.setAttribute("x", String(s.l));
      cover?.setAttribute("width", String(s.r - s.l));
      // The cover only starts at real completion: earlier it hid the wave while work was still going on.
      cover?.setAttribute("opacity", (levelsNow.current[i] ?? 0) >= 1 ? "1" : "0");
      pillClips.current[i]?.setAttribute("x", String(s.l));
      pillClips.current[i]?.setAttribute("width", String(s.r - s.l));
    }
    for (let j = 0; j < n - 1; j++) {
      const a = spans[j]!;
      const b = spans[j + 1]!;
      const connect = clamp01(sp[jointIndex(j, 0)]?.x ?? 0);
      // One colour runs from the previous pill's colour, about SPREAD px before the waist, to the next pill's colour
      // at its edge (the next pill's own liquid takes over there). With an empty next pill the colour stays the previous one
      // and fades out over SPREAD px, so the liquid reads as stretching into it.
      // Uses the drawn level, so the waist colour gives way to the next liquid as soon as that liquid is drawn.
      const nextMix = clamp01(drawnLevel(levelsNow.current[j + 1] ?? 0) * 8);
      const from = COLORS[j % COLORS.length]!;
      const to = mix(from, COLORS[(j + 1) % COLORS.length]!, nextMix);
      const x0 = a.r - SPREAD;
      const x1 = b.l + SPREAD;
      const grad = waistGrads.current[j];
      grad?.setAttribute("x1", x0.toFixed(2));
      grad?.setAttribute("x2", x1.toFixed(2));
      for (let k = 0; k <= WAIST_STOPS; k++) {
        const xs = x0 + ((x1 - x0) * k) / WAIST_STOPS;
        const t = clamp01((xs - x0) / (b.l - x0));
        const stop = waistStops.current[j * (WAIST_STOPS + 1) + k];
        stop?.setAttribute("stop-color", mix(from, to, t));
        stop?.setAttribute("stop-opacity", spreadAlpha(xs, b.l).toFixed(3));
      }
      const waist = waists.current[j];
      waist?.setAttribute("x", x0.toFixed(2));
      waist?.setAttribute("width", (x1 - x0).toFixed(2));
      waist?.setAttribute("opacity", connect.toFixed(3));
    }
  };

  // Goals for every spring: levels from the targets, joints from the pointer, hover hysteresis and neighbours.
  const computeGoals = () => {
    const lv = levelsNow.current;
    const { spans } = geo.current;
    const p = pointer.current;
    const calm = reducedMotion();
    goals.current.length = n + JOINT_VALUES * Math.max(0, n - 1);
    lv.forEach((t, i) => (goals.current[i] = holding.current[i] ? 0 : drawnLevel(t)));
    for (let j = 0; j < n - 1; j++) {
      const strength = p && spans[j] && spans[j + 1] ? pointerStrength(p.x, p.y, spans[j]!, spans[j + 1]!) : 0;
      hover.current[j] = nextHover(hover.current[j] ?? false, strength);
      const g = jointGoal(lv[j] ?? 0, lv[j + 1] ?? 0, strength, hover.current[j]!, p ? p.y : null);
      goals.current[jointIndex(j, 0)] = g.connect;
      goals.current[jointIndex(j, 1)] = calm ? 0 : g.bulge;
      goals.current[jointIndex(j, 2)] = calm ? 0 : g.lean;
      goals.current[jointIndex(j, 3)] = calm ? 0 : g.thick;
    }
  };

  const updateGoals = () => {
    computeGoals();
    // A different number of steps changes the spring layout: start those springs at their goals.
    if (springs.current.length !== goals.current.length) springs.current = goals.current.map((x) => ({ x, v: 0 }));
    kick();
  };

  const tick = (now: number) => {
    const dt = Math.min(1 / 30, last.current ? (now - last.current) / 1000 : 1 / 60);
    last.current = now;
    // A held level starts once its joint has reached the connecting point (or can no longer connect).
    for (let i = 1; i < n; i++) {
      if (!holding.current[i]) continue;
      const j = i - 1;
      const connected = (springs.current[jointIndex(j, 0)]?.x ?? 0) >= JOIN_POINT;
      if (connected || (goals.current[jointIndex(j, 0)] ?? 0) < 0.5) {
        holding.current[i] = false;
        goals.current[i] = drawnLevel(levelsNow.current[i] ?? 0);
      }
    }
    let moving = false;
    springs.current.forEach((sp, i) => {
      const target = goals.current[i] ?? 0;
      const level = i < n;
      const w = level ? OMEGA : OMEGA_JOINT;
      const a = w * w * (target - sp.x) - 2 * w * sp.v;
      sp.v += a * dt;
      sp.x += sp.v * dt;
      const settled = level
        ? Math.abs(target - sp.x) < LEVEL_TOL && Math.abs(sp.v) < LEVEL_TOL
        : Math.abs(target - sp.x) < JOINT_TOL && Math.abs(sp.v) < JOINT_VEL;
      if (settled) {
        sp.x = target;
        sp.v = 0;
      } else {
        moving = true;
      }
    });
    draw();
    frame.current = moving ? requestAnimationFrame(tick) : null;
    if (!moving) last.current = 0;
  };

  // Reduced motion: every state changes at once, no frames are requested.
  const kick = () => {
    if (reducedMotion()) {
      goals.current.forEach((target, i) => (springs.current[i] = { x: target, v: 0 }));
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      draw();
      return;
    }
    if (frame.current !== null) return;
    frame.current = requestAnimationFrame(tick);
  };

  const measure = () => {
    const el = root.current;
    const spans = pillEls.current.map((p) => (p ? { l: p.offsetLeft, r: p.offsetLeft + p.offsetWidth } : { l: 0, r: 0 }));
    geo.current = { w: el?.clientWidth ?? 0, spans };
    svg.current?.setAttribute("viewBox", `0 0 ${geo.current.w} ${PILL_H}`);
  };

  // Layout effect: the first position is set before paint, so mounting never animates.
  useLayoutEffect(() => {
    levelsNow.current = targets;
    measure();
    computeGoals();
    springs.current = goals.current.map((x) => ({ x, v: 0 }));
    draw();
    // Only a resize re-measures the pills; the step count re-runs this effect.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      measure();
      draw();
    });
    if (root.current) ro?.observe(root.current);
    return () => ro?.disconnect();
  }, [n]);

  useEffect(() => {
    const before = levelsNow.current;
    targets.forEach((t, i) => {
      if (i === 0) return;
      if (t <= 0) holding.current[i] = false;
      else if (before[i] === 0 && targets[i - 1]! >= FULL && !holdUsed.current[i]) {
        holding.current[i] = true;
        holdUsed.current[i] = true;
      }
    });
    levelsNow.current = targets;
    if (geo.current.spans.length !== n) measure();
    updateGoals();
  }, [targetKey]);

  // Pointer: one listener on the stepper element, removed on unmount. Touch and keyboard never depend on it.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const r = el.getBoundingClientRect();
      pointer.current = { x: e.clientX - r.left, y: e.clientY - r.top };
      updateGoals();
    };
    const onLeave = () => {
      pointer.current = null;
      updateGoals();
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [n]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    },
    [],
  );

  return (
    <div ref={root} className={cn("relative w-full", className)}>
      <svg
        ref={svg}
        aria-hidden="true"
        focusable="false"
        className="pointer-events-none absolute inset-x-0 top-0 h-[76px] w-full overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <clipPath id={`${uid}-sil`}>
            <path ref={silClip} />
          </clipPath>
          {steps.slice(1).map((_, j) => (
            <linearGradient
              key={`g${j}`}
              ref={(el) => void (waistGrads.current[j] = el)}
              id={`${uid}-wg-${j}`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              x2="1"
              y1="0"
              y2="0"
            >
              {Array.from({ length: WAIST_STOPS + 1 }, (_, k) => (
                <stop key={k} offset={k / WAIST_STOPS} stopColor={COLORS[j % COLORS.length]} ref={(el) => void (waistStops.current[j * (WAIST_STOPS + 1) + k] = el)} />
              ))}
            </linearGradient>
          ))}
          {steps.map((_, i) => (
            <clipPath key={`p${i}`} id={`${uid}-pc-${i}`}>
              <rect ref={(el) => void (pillClips.current[i] = el)} y="0" height={PILL_H} />
            </clipPath>
          ))}
        </defs>
        <path ref={silFill} fill="var(--secondary)" />
        <g clipPath={`url(#${uid}-sil)`}>
          {steps.map((s, i) => {
            const t = targets[i]!;
            const color = COLORS[i % COLORS.length]!;
            const partial = t > 0 && t < 1;
            return (
              <g key={s.label} clipPath={`url(#${uid}-pc-${i})`}>
                <g ref={(el) => void (liquids.current[i] = el)} visibility="hidden">
                  <g className={cn(partial && "liquid-drift")}>
                    <g className="liquid-wave-back" opacity={0.45}>
                      <path d={BACK_D} fill={color} />
                    </g>
                    <g className="liquid-wave-front">
                      <path d={FRONT_D} fill={color} />
                    </g>
                  </g>
                  <rect ref={(el) => void (solids.current[i] = el)} y="0" height={PILL_H} fill={color} />
                </g>
                <rect ref={(el) => void (covers.current[i] = el)} y="0" height={PILL_H} fill={color} opacity={0} />
              </g>
            );
          })}
          {steps.slice(1).map((_, k) => (
            <rect key={`w${k}`} ref={(el) => void (waists.current[k] = el)} y="0" height={PILL_H} fill={`url(#${uid}-wg-${k})`} opacity={0} />
          ))}
        </g>
        <path ref={silHi} fill="none" stroke="#FFFFFF" strokeOpacity={0.22} strokeWidth={1.2} />
        <path ref={silLine} fill="none" stroke="var(--control-border)" strokeWidth={1} />
      </svg>
      <div className="flex items-start gap-3">
        {steps.map((s, i) => {
          const t = targets[i]!;
          return (
            <div key={s.label} className="flex min-w-0 flex-1 flex-col gap-2">
              <div
                ref={(el) => void (pillEls.current[i] = el)}
                role="progressbar"
                data-active={s.active ? "on" : undefined}
                aria-label={s.label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(t * 100)}
                aria-valuetext={s.value ? `${s.value}, ${s.caption}` : s.caption}
                className="relative h-[76px]"
              >
                {/* Above the liquid, below the text. Only the svg moves (CSS), and only while the step is active. */}
                <span aria-hidden="true" className="liquid-light pointer-events-none absolute inset-0 overflow-hidden rounded-full">
                  <svg className="liquid-light-wave" width={FLOW_W} height={PILL_H} viewBox={`0 0 ${FLOW_W} ${PILL_H}`}>
                    {FLOW_SHAPES.map((f, j) => (
                      <path key={j} d={f.d} fill={FLOW_TINTS[i]} fillOpacity={f.alpha * FLOW_SCALE[i]!} />
                    ))}
                  </svg>
                </span>
                <div className="relative flex h-full flex-wrap content-center items-center justify-between gap-x-2 px-[26px] text-[14px] font-semibold text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.35)]">
                  <span className="min-w-0 truncate">{s.label}</span>
                  {s.value !== undefined && <span className="shrink-0 whitespace-nowrap tabular-nums">{s.value}</span>}
                </div>
              </div>
              <div className="space-y-1 px-1">
                <p className="text-xs text-muted-foreground">{s.caption}</p>
                {s.note && (
                  <p className="flex items-start gap-1.5 text-xs text-foreground">
                    <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                    {s.note}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
