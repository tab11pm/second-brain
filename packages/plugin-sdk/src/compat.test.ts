import { expect, test } from "vitest";
import { checkCompatibility } from "./compat";

test("compatible range", () => {
  expect(checkCompatibility("^1.0.0")).toEqual({ ok: true });
});

test("a 1.0 plugin still runs on the 1.1 host", () => {
  expect(checkCompatibility("^1.0.0")).toEqual({ ok: true });
  expect(checkCompatibility("^1.1.0")).toEqual({ ok: true });
});

test("unknown major is unsupported", () => {
  expect(checkCompatibility("^2.0.0")).toEqual({ ok: false, reason: "unsupported_major" });
});

test("same major but host outside range is unsatisfied", () => {
  expect(checkCompatibility(">=1.5.0")).toEqual({ ok: false, reason: "unsatisfied" });
});

test("any range the host satisfies is compatible", () => {
  expect(checkCompatibility("*")).toEqual({ ok: true });
});

test("garbage range is invalid", () => {
  expect(checkCompatibility("not a range")).toEqual({ ok: false, reason: "invalid_range" });
});
