import { describe, expect, test } from "vitest";
import { estimateTokens } from "./estimate";

describe("estimateTokens", () => {
  test("rounds up chars / 4", () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(4)).toBe(1);
    expect(estimateTokens(4001)).toBe(1001);
  });
});
