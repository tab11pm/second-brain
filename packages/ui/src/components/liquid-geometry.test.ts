import { describe, expect, it } from "vitest";
import {
  HALF_H,
  HOVER_RANGE,
  K_JOIN,
  LEAN_MAX,
  SPREAD,
  halfHeight,
  jointBlend,
  jointGoal,
  nextHover,
  pointerStrength,
  MIN_DRAWN,
  drawnLevel,
  shiftFor,
  silhouettePath,
  smin,
  spreadAlpha,
} from "./liquid-geometry";

// Two pills of 240px with a 12px gap, the same layout as the stepper at 760px.
const spans = [
  { l: 0, r: 240 },
  { l: 252, r: 492 },
];
const MID = 246;
// About a third of the 76px pill is 25px; the joined waist must sit in 22..32.
const PILL_THIRD_MIN = 22;
const PILL_THIRD_MAX = 32;

describe("smin", () => {
  it("is the plain minimum without a blend", () => {
    expect(smin(3, 5, 0)).toBe(3);
  });
  it("fills the band between two surfaces that are close", () => {
    expect(smin(6, 6, 24)).toBeLessThan(6);
    expect(smin(-10, 20, 24)).toBe(-10);
  });
});

describe("halfHeight", () => {
  it("is the full pill height inside a pill and zero far outside", () => {
    expect(halfHeight(120, spans, [0])).toBe(HALF_H);
    expect(halfHeight(-50, spans, [0])).toBe(0);
  });
  it("is zero in the gap when the pills are apart", () => {
    expect(halfHeight(MID, spans, [0])).toBe(0);
  });
  it("keeps a waist of about a third of the pill once joined", () => {
    const waist = halfHeight(MID, spans, [K_JOIN]) * 2;
    expect(waist).toBeGreaterThan(PILL_THIRD_MIN);
    expect(waist).toBeLessThan(PILL_THIRD_MAX);
  });
  it("bulges the caps about 4 to 5 px towards each other without joining", () => {
    // The cap tip of the left pill is at x = 240. With a full bulge it reaches x = 244 at the centre line.
    expect(halfHeight(243, spans, [0], [1])).toBeGreaterThan(0);
    expect(halfHeight(246, spans, [0], [1])).toBe(0);
    expect(halfHeight(243, spans, [0], [0])).toBe(0);
  });
});

describe("silhouettePath", () => {
  it("draws two closed outlines when the pills are apart", () => {
    const { d } = silhouettePath(spans, [0], [0]);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(d.match(/Z/g)).toHaveLength(2);
  });
  it("draws one outline through the waist when joined", () => {
    const { d } = silhouettePath(spans, [K_JOIN], [0]);
    expect(d.match(/M/g)).toHaveLength(1);
  });
  it("moves the waist vertically with a lean, and keeps it inside the pill height", () => {
    const top = silhouettePath(spans, [K_JOIN], [LEAN_MAX]).d;
    const bottom = silhouettePath(spans, [K_JOIN], [-LEAN_MAX]).d;
    expect(top).not.toBe(bottom);
    for (const d of [top, bottom]) {
      const ys = (d.match(/,-?[\d.]+/g) ?? []).map((m) => Number(m.slice(1)));
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ys)).toBeLessThanOrEqual(2 * HALF_H);
    }
    expect(silhouettePath([], [], []).d).toBe("");
  });
  it("gives the upper edge alone for the highlight", () => {
    const { top, d } = silhouettePath(spans, [K_JOIN], [0]);
    expect(top.match(/M/g)).toHaveLength(1);
    expect(top.match(/Z/g)).toBeNull();
    expect(d.length).toBeGreaterThan(top.length);
  });
});

describe("shiftFor", () => {
  it("reaches about 20 px at the waist for a full lean, and never leaves the pill", () => {
    const waistH = 13;
    expect(shiftFor(LEAN_MAX, waistH)).toBeGreaterThan(18);
    expect(shiftFor(LEAN_MAX, waistH)).toBeLessThan(HALF_H - waistH);
    expect(shiftFor(1e6, waistH)).toBeLessThanOrEqual(HALF_H - waistH + 1e-9);
    expect(shiftFor(LEAN_MAX, HALF_H)).toBe(0);
  });
});

describe("spreadAlpha", () => {
  it("is full up to the edge and eases to zero over SPREAD px", () => {
    expect(spreadAlpha(100, 100)).toBe(1);
    expect(spreadAlpha(100 + SPREAD, 100)).toBe(0);
    expect(spreadAlpha(100 + SPREAD / 2, 100)).toBeCloseTo(0.5, 2);
    // Eased: the first step is slower than linear.
    expect(spreadAlpha(100 + SPREAD / 4, 100)).toBeGreaterThan(0.75);
  });
});

describe("jointGoal", () => {
  it("counts 966 of 968 as full, so the joint joins the next step that has liquid", () => {
    expect(jointGoal(966 / 968, 0.4, 0, false, null).connect).toBe(1);
  });
  it("does not join from a step that is not full", () => {
    expect(jointGoal(0.96, 0.5, 1, true, 40).connect).toBe(0);
  });
  it("keeps full-next-empty apart at rest and joins it on hover", () => {
    expect(jointGoal(1, 0, 0, false, null).connect).toBe(0);
    expect(jointGoal(1, 0, 0.6, true, 40).connect).toBe(1);
  });
  it("bulges the glass without liquid when the previous step is not full", () => {
    const g = jointGoal(0.5, 0, 1, true, 40);
    expect(g.connect).toBe(0);
    expect(g.bulge).toBe(1);
  });
  it("leans the joined waist towards the pointer and thickens it", () => {
    const top = jointGoal(1, 1, 1, true, 0);
    const bottom = jointGoal(1, 1, 1, true, 76);
    expect(top.lean).toBeLessThan(0);
    expect(bottom.lean).toBeGreaterThan(0);
    expect(bottom.thick).toBe(1);
  });
});

describe("pointerStrength", () => {
  const a = spans[0]!;
  const b = spans[1]!;
  it("is strongest at the joint and gone past the hover range", () => {
    expect(pointerStrength(246, HALF_H, a, b)).toBe(1);
    expect(pointerStrength(246 + HOVER_RANGE + 5, 400, a, b)).toBe(0);
  });
  it("gives at least half over either pill", () => {
    expect(pointerStrength(10, 10, a, b)).toBeGreaterThanOrEqual(0.5);
    expect(pointerStrength(480, 60, a, b)).toBeGreaterThanOrEqual(0.5);
  });
});

describe("nextHover", () => {
  it("connects at 0.5 and releases below 0.35, holding in between", () => {
    expect(nextHover(false, 0.5)).toBe(true);
    expect(nextHover(true, 0.4)).toBe(true);
    expect(nextHover(true, 0.3)).toBe(false);
  });
});

describe("jointBlend", () => {
  it("adds the hover thickness to the joined blend", () => {
    expect(jointBlend({ connect: 0, thick: 0 })).toBe(0);
    expect(jointBlend({ connect: 1, thick: 0 })).toBe(K_JOIN);
    expect(jointBlend({ connect: 1, thick: 1 })).toBeGreaterThan(K_JOIN);
  });
});

describe("drawnLevel", () => {
  it("keeps 0 hidden and 1 full, and draws any started step at least MIN_DRAWN", () => {
    expect(drawnLevel(0)).toBe(0);
    expect(drawnLevel(1)).toBe(1);
    expect(drawnLevel(4 / 25527)).toBeGreaterThanOrEqual(MIN_DRAWN);
    expect(drawnLevel(4 / 25527)).toBeGreaterThan(0.002);
  });
  it("is monotone across the whole range", () => {
    let prev = -1;
    for (let i = 0; i <= 1000; i++) {
      const v = drawnLevel(i / 1000);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

