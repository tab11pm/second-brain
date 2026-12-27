import { describe, expect, it } from "vitest";
import { count, formatDay, periodSince, plural } from "./format";

const NOW = new Date(2026, 11, 27, 12, 0, 0);
const F = ["карточка", "карточки", "карточек"] as [string, string, string];

describe("plural", () => {
  it("picks the Russian form for each count", () => {
    expect([1, 21, 101].map((n) => plural(n, F))).toEqual(["карточка", "карточка", "карточка"]);
    expect([2, 3, 4, 22].map((n) => plural(n, F))).toEqual(["карточки", "карточки", "карточки", "карточки"]);
    expect([0, 5, 11, 12, 14, 25, 111].map((n) => plural(n, F))).toEqual(Array(7).fill("карточек"));
  });

  it("writes the number with a Russian thousands separator", () => {
    expect(count(25000, F)).toBe(`${(25000).toLocaleString("ru-RU")} карточек`);
  });
});

describe("formatDay", () => {
  it("drops the year for the current year and adds it otherwise", () => {
    expect(formatDay(new Date(2026, 10, 10, 12).toISOString(), NOW)).toBe("10 ноября");
    expect(formatDay(new Date(2025, 7, 18, 12).toISOString(), NOW)).toMatch(/^18 августа 2025/);
  });

  it("is empty without a date", () => {
    expect(formatDay(null, NOW)).toBe("");
  });
});

describe("periodSince", () => {
  it("is three months back, or no bound for all time", () => {
    expect(periodSince("all", NOW)).toBeUndefined();
    expect(periodSince("m3", NOW)).toBe(new Date(2026, 8, 27, 12, 0, 0).toISOString());
  });
});
