// Pure geometry and joint rules for LiquidStepper. No DOM here, so it runs in node and in tests.

export const PILL_H = 76;
export const HALF_H = PILL_H / 2;
// Corner radius of a pill: a full capsule end, so the cap is a half circle.
export const CORNER = HALF_H;
// Level from which a pill counts as visually full ("966 of 968" is full).
export const FULL = 0.97;
// Pointer strength falls to zero this far (px) from a joint.
export const HOVER_RANGE = 140;
// Blend radius (px) of a fully joined waist: about 27px tall at the middle (a third of the pill).
export const K_JOIN = 32;
// Two pills 12px apart have closed at the middle once the blend reaches 24px: that is the connecting point.
export const JOIN_POINT = 0.75;
// Extra blend while hovering a joined waist: a little thicker.
export const K_THICK = 5;
// Glass bulge on hover without liquid: how far the caps reach towards each other, px.
export const BULGE_PX = 5;
const BULGE_SIGMA = 9;
// Largest vertical lean of the waist towards the pointer, px, measured at the waist.
export const LEAN_MAX = 30;
// The colour and the glow of a joined waist reach this far into each pill (px).
export const SPREAD = 65;

// A started step always shows liquid: any ratio above 0 is drawn at least MIN_DRAWN of the pill, so a
// 4 of 25527 step still has a visible, moving front. Mapping is monotone; 0 stays 0 and 1 stays 1.
export const MIN_DRAWN = 0.18;
export function drawnLevel(ratio: number): number {
  if (ratio <= 0) return 0;
  if (ratio >= 1) return 1;
  return MIN_DRAWN + (1 - MIN_DRAWN) * ratio;
}

export type Span = { l: number; r: number };
export type Goal = { connect: number; bulge: number; lean: number; thick: number };

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

// Polynomial smooth minimum: plain min when k is 0, a fillet over a band of width k otherwise.
export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}

// Signed distance to one pill (capsule, centred on y = 0).
export function pillDist(x: number, y: number, s: Span): number {
  const cx = (s.l + s.r) / 2;
  const bx = (s.r - s.l) / 2;
  const qx = Math.abs(x - cx) - (bx - CORNER);
  const qy = Math.abs(y) - (HALF_H - CORNER);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER;
}

// Distance to the whole row. ks[j] blends pill j with pill j+1 (0 keeps them apart);
// bulges[j] pushes the caps of joint j towards each other by that many px.
export function rowDist(x: number, y: number, spans: Span[], ks: number[], bulges: number[] = []): number {
  let d = pillDist(x, y, spans[0]!);
  for (let i = 1; i < spans.length; i++) {
    const di = pillDist(x, y, spans[i]!);
    d = (ks[i - 1] ?? 0) > 0 ? smin(d, di, ks[i - 1]!) : Math.min(d, di);
  }
  for (let j = 0; j < spans.length - 1; j++) {
    const b = bulges[j] ?? 0;
    if (b <= 0) continue;
    const jx = (spans[j]!.r + spans[j + 1]!.l) / 2;
    d -= BULGE_PX * b * Math.exp(-((x - jx) ** 2) / (2 * BULGE_SIGMA ** 2));
  }
  return d;
}

// Half height of the silhouette at x, from the centre line; 0 outside the shape. Bisection in y.
export function halfHeight(x: number, spans: Span[], ks: number[], bulges: number[] = []): number {
  const f = (y: number) => rowDist(x, y, spans, ks, bulges);
  if (f(0) > 0) return 0;
  if (f(HALF_H) <= 0) return HALF_H;
  let lo = 0;
  let hi = HALF_H;
  for (let i = 0; i < 11; i++) {
    const m = (lo + hi) / 2;
    if (f(m) <= 0) lo = m;
    else hi = m;
  }
  return lo;
}

const STEP = 2;
const LEAN_SIGMA = 24;

// Lean of the waist at x: each joint's lean, faded out away from the joint.
export function leanAt(x: number, spans: Span[], leans: number[]): number {
  let lean = 0;
  for (let j = 0; j < spans.length - 1; j++) {
    const jx = (spans[j]!.r + spans[j + 1]!.l) / 2;
    lean += (leans[j] ?? 0) * Math.exp(-((x - jx) ** 2) / (2 * LEAN_SIGMA ** 2));
  }
  return lean;
}

// Vertical centre of the section at x. It moves by up to `room` (the space left above and below the section),
// through tanh, so the outline never leaves the pill and the curve has no kink where it meets the flat ends.
export function shiftFor(lean: number, h: number): number {
  const room = HALF_H - h;
  if (room <= 1e-6) return 0;
  return room * Math.tanh(lean / room);
}

// Outline of the whole row: `d` is one closed path per connected run (the clip, the glass and the stroke),
// `top` is the upper edge only (the highlight). Both use the same samples.
export function silhouettePath(spans: Span[], ks: number[], leans: number[], bulges: number[] = []): { d: string; top: string } {
  if (spans.length === 0) return { d: "", top: "" };
  const x0 = spans[0]!.l;
  const x1 = spans[spans.length - 1]!.r;
  let d = "";
  let top = "";
  let run: { x: number; t: number; b: number }[] = [];
  const fmt = (p: [number, number]) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
  const flush = () => {
    if (run.length > 1) {
      const up = run.map((p): [number, number] => [p.x, p.t]);
      const down = run.map((p): [number, number] => [p.x, p.b]).reverse();
      d += `M${up.map(fmt).join("L")}L${down.map(fmt).join("L")}Z`;
      // The highlight sits 1px inside the top edge.
      top += `M${up.map((p): [number, number] => [p[0], p[1] + 1]).map(fmt).join("L")}`;
    }
    run = [];
  };
  for (let x = x0; x <= x1 + 1e-9; x += STEP) {
    const h = halfHeight(x, spans, ks, bulges);
    if (h <= 0.05) {
      flush();
      continue;
    }
    const shift = shiftFor(leanAt(x, spans, leans), h);
    run.push({ x, t: HALF_H + shift - h, b: HALF_H + shift + h });
  }
  flush();
  return { d, top };
}

// Opacity of the waist colour at x: full up to the next pill's edge, then eased out over SPREAD px.
export function spreadAlpha(x: number, edge: number): number {
  if (x <= edge) return 1;
  const t = clamp01((x - edge) / SPREAD);
  return 1 - t * t * (3 - 2 * t);
}

// Pointer strength for joint j: near the joint it grows to 1, over either pill it is at least 0.5.
export function pointerStrength(px: number, py: number, a: Span, b: Span): number {
  const jx = (a.r + b.l) / 2;
  const near = clamp01(1 - Math.hypot(px - jx, py - HALF_H) / HOVER_RANGE);
  const inY = py >= 0 && py <= PILL_H;
  const onPill = inY && ((px >= a.l && px <= a.r) || (px >= b.l && px <= b.r));
  return Math.max(near, onPill ? 0.5 : 0);
}

// Hysteresis: hover connects at 0.5 and releases below 0.35, so the joint does not flicker.
export function nextHover(was: boolean, strength: number): boolean {
  if (strength >= 0.5) return true;
  if (strength < 0.35) return false;
  return was;
}

// What one joint should be doing. prevLevel/nextLevel are the step fractions (0..1).
// Full previous step: joins when the next has liquid, or connects on hover. Otherwise the glass bulges on hover.
export function jointGoal(prevLevel: number, nextLevel: number, strength: number, hover: boolean, pointerY: number | null): Goal {
  const full = prevLevel >= FULL;
  const connect = full && (nextLevel > 0 || hover) ? 1 : 0;
  const bulge = full ? 0 : strength;
  const lean = connect && pointerY !== null ? Math.max(-1, Math.min(1, (pointerY - HALF_H) / HALF_H)) * LEAN_MAX * strength : 0;
  return { connect, bulge, lean, thick: connect * strength };
}

// Blend radius for a joint from its spring values (connect 0..1, thick 0..1).
export function jointBlend(s: { connect: number; thick: number }): number {
  return s.connect * K_JOIN + s.thick * K_THICK;
}
