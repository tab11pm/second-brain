import { expect, test } from "vitest";
import { ageInDays, combineScore } from "./rank";

const NOW = new Date("2026-11-11T00:00:00.000Z");

test("more negative rank scores higher", () => expect(combineScore(-5, 0, false)).toBeGreaterThan(combineScore(-1, 0, false)));
test("freshness halves at 120 days", () => expect(combineScore(-4, 120, true)).toBeCloseTo(2));
test("unknown date gets no age penalty", () => expect(combineScore(-4, null, true)).toBe(4));
test("freshness is ignored when not preferred", () => expect(combineScore(-4, 120, false)).toBe(4));
test("future date is clamped", () => expect(ageInDays("2027-01-01T00:00:00Z", NOW)).toBe(0));
test("age is measured in days from the event date", () => expect(ageInDays("2026-11-10T00:00:00Z", NOW)).toBe(1));
test("unknown event date has no age", () => expect(ageInDays(null, NOW)).toBeNull());
