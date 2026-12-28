import { SbError, type SerializedError } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import type { JobRow } from "../rows";
import { newJob } from "../import/schedule";
import { backoffMs, QUOTA_HOLD_MS, RETRY_POLICY, startBlockedReason, transition, type JobEvent } from "./machine";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const NOW_ISO = "2026-11-11T10:00:00.000Z";
const PAST_ISO = "2026-11-11T09:59:00.000Z";
const LEASE_MS = 60_000;
const RETRYABLE: SerializedError = { code: "net", message: "timeout", retryable: true };
const FATAL: SerializedError = { code: "bad", message: "bad input", retryable: false };

function job(over: Partial<JobRow> = {}): JobRow {
  return {
    id: "j1",
    type: "card",
    deduplicationKey: "k1",
    payload: {},
    state: "queued",
    attempts: 0,
    nextAttemptAt: null,
    leaseUntil: null,
    blockedReason: null,
    error: null,
    projectId: "p1",
    createdAt: "2026-11-11T09:00:00.000Z",
    updatedAt: "2026-11-11T09:00:00.000Z",
    ...over,
  };
}

const running = (over: Partial<JobRow> = {}) =>
  job({ state: "running", attempts: 1, leaseUntil: "2026-11-11T10:01:00.000Z", ...over });

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error("expected transition to throw");
}

describe("transition table (SPEC 9.1)", () => {
  test.each([
    ["queued → running on start", job(), { type: "start", leaseMs: LEASE_MS }, "running"],
    ["queued → cancelled", job(), { type: "cancel" }, "cancelled"],
    ["running → succeeded", running(), { type: "succeed" }, "succeeded"],
    ["running → retry_wait on retryable fail", running(), { type: "fail", error: RETRYABLE }, "retry_wait"],
    ["running → failed on non-retryable fail", running(), { type: "fail", error: FATAL }, "failed"],
    ["running → cancelled", running(), { type: "cancel" }, "cancelled"],
    ["running → queued on lease expiry", running(), { type: "leaseExpired" }, "queued"],
    [
      "retry_wait → queued when due",
      job({ state: "retry_wait", attempts: 1, nextAttemptAt: PAST_ISO }),
      { type: "wake" },
      "queued",
    ],
    ["retry_wait → cancelled", job({ state: "retry_wait", attempts: 1, nextAttemptAt: PAST_ISO }), { type: "cancel" }, "cancelled"],
    ["failed → queued on manual retry", job({ state: "failed", attempts: 5, error: FATAL }), { type: "manualRetry" }, "queued"],
    ["failed → cancelled", job({ state: "failed", attempts: 5, error: FATAL }), { type: "cancel" }, "cancelled"],
  ] as [string, JobRow, JobEvent, JobRow["state"]][])("%s", (_name, from, ev, to) => {
    expect(transition(from, ev, NOW).state).toBe(to);
  });
});

describe("invalid transitions", () => {
  test("succeeded → start throws invalid_transition", () => {
    const e = thrown(() => transition(job({ state: "succeeded" }), { type: "start", leaseMs: LEASE_MS }, NOW));
    expect(e).toBeInstanceOf(SbError);
    expect(e).toMatchObject({ code: "invalid_transition", retryable: false });
    expect((e as SbError).message).toMatch(/succeeded/);
    expect((e as SbError).message).toMatch(/start/);
  });

  test("cancelled → manualRetry throws invalid_transition", () => {
    const e = thrown(() => transition(job({ state: "cancelled" }), { type: "manualRetry" }, NOW));
    expect(e).toMatchObject({ code: "invalid_transition", retryable: false });
    expect((e as SbError).message).toMatch(/cancelled/);
    expect((e as SbError).message).toMatch(/manualRetry/);
  });

  test.each([
    ["queued", { type: "succeed" }],
    ["queued", { type: "wake" }],
    ["running", { type: "start", leaseMs: LEASE_MS }],
    ["retry_wait", { type: "start", leaseMs: LEASE_MS }],
    ["failed", { type: "wake" }],
  ] as [JobRow["state"], JobEvent][])("%s rejects %j", (state, ev) => {
    expect(thrown(() => transition(job({ state }), ev, NOW))).toMatchObject({ code: "invalid_transition" });
  });
});

describe("start", () => {
  test("increments attempts, sets lease, clears blockedReason", () => {
    const next = transition(job({ blockedReason: "budget_exhausted" }), { type: "start", leaseMs: LEASE_MS }, NOW);
    expect(next).toMatchObject({
      state: "running",
      attempts: 1,
      leaseUntil: "2026-11-11T10:01:00.000Z",
      blockedReason: null,
      updatedAt: NOW_ISO,
    });
  });
});

describe("fail and backoff", () => {
  test("backoff doubles from baseMs and caps at maxMs", () => {
    expect(backoffMs(1)).toBe(2_000);
    expect(backoffMs(2)).toBe(4_000);
    expect(backoffMs(3)).toBe(8_000);
    expect(backoffMs(20)).toBe(300_000);
  });

  test.each([
    [1, 2_000],
    [2, 4_000],
    [3, 8_000],
  ])("retryable fail after attempt %i schedules nextAttemptAt + %i ms", (attempts, delay) => {
    const next = transition(running({ attempts }), { type: "fail", error: RETRYABLE }, NOW);
    expect(next.state).toBe("retry_wait");
    expect(next.nextAttemptAt).toBe(new Date(NOW.getTime() + delay).toISOString());
    expect(next.leaseUntil).toBeNull();
    expect(next.error).toEqual(RETRYABLE);
  });

  test("retryable fail at maxAttempts goes to failed", () => {
    const next = transition(running({ attempts: RETRY_POLICY.maxAttempts }), { type: "fail", error: RETRYABLE }, NOW);
    expect(next.state).toBe("failed");
    expect(next.nextAttemptAt).toBeNull();
  });

  test("non-retryable fail goes to failed immediately", () => {
    const next = transition(running({ attempts: 1 }), { type: "fail", error: FATAL }, NOW);
    expect(next).toMatchObject({ state: "failed", nextAttemptAt: null, error: FATAL });
  });
});

describe("lease, wake and manual retry", () => {
  test("lease expiry requeues without consuming an attempt", () => {
    const next = transition(running({ attempts: 2 }), { type: "leaseExpired" }, NOW);
    expect(next).toMatchObject({ state: "queued", attempts: 2, leaseUntil: null });
  });

  test("wake before nextAttemptAt returns an unchanged copy", () => {
    const from = job({ state: "retry_wait", attempts: 1, nextAttemptAt: "2026-11-11T10:00:05.000Z" });
    const next = transition(from, { type: "wake" }, NOW);
    expect(next).toEqual(from);
    expect(next).not.toBe(from);
  });

  test("wake at nextAttemptAt moves to queued and clears nextAttemptAt", () => {
    const next = transition(job({ state: "retry_wait", attempts: 1, nextAttemptAt: NOW_ISO }), { type: "wake" }, NOW);
    expect(next).toMatchObject({ state: "queued", nextAttemptAt: null, updatedAt: NOW_ISO });
  });

  test("manual retry resets attempts and clears error and nextAttemptAt", () => {
    const next = transition(job({ state: "failed", attempts: 5, error: FATAL }), { type: "manualRetry" }, NOW);
    expect(next).toMatchObject({ state: "queued", attempts: 0, error: null, nextAttemptAt: null });
  });
});

describe("terminal bookkeeping", () => {
  test("succeed clears lease and error", () => {
    const next = transition(running({ error: RETRYABLE }), { type: "succeed" }, NOW);
    expect(next).toMatchObject({ state: "succeeded", leaseUntil: null, error: null, updatedAt: NOW_ISO });
  });

  test("cancel keeps the last error for diagnostics", () => {
    const next = transition(job({ state: "failed", attempts: 5, error: FATAL }), { type: "cancel" }, NOW);
    expect(next).toMatchObject({ state: "cancelled", error: FATAL });
  });

  test("transition never mutates its input", () => {
    const from = running({ attempts: 1 });
    const snapshot = structuredClone(from);
    const next = transition(from, { type: "fail", error: RETRYABLE }, NOW);
    expect(from).toEqual(snapshot);
    expect(next).not.toBe(from);
  });
});

describe("startBlockedReason", () => {
  const env = (providerConfigured: boolean, budgetExhausted: boolean, quotaHeld = false) => ({ providerConfigured, budgetExhausted, quotaHeld });

  test("card job without provider is blocked as provider_not_configured", () => {
    expect(startBlockedReason(job({ type: "card" }), env(false, false))).toBe("provider_not_configured");
  });

  test("provider check runs before the budget check", () => {
    expect(startBlockedReason(job({ type: "card" }), env(false, true))).toBe("provider_not_configured");
  });

  test("card job with exhausted budget is blocked as budget_exhausted", () => {
    expect(startBlockedReason(job({ type: "card" }), env(true, true))).toBe("budget_exhausted");
  });

  test("card job with provider and budget is not blocked", () => {
    expect(startBlockedReason(job({ type: "card" }), env(true, false))).toBeNull();
  });

  test("import job is never blocked", () => {
    expect(startBlockedReason(job({ type: "import" }), env(false, true))).toBeNull();
  });

  test("card job under a quota hold is blocked as quota_exhausted, after the provider and budget checks", () => {
    expect(startBlockedReason(job({ type: "card" }), env(true, false, true))).toBe("quota_exhausted");
    expect(startBlockedReason(job({ type: "card" }), env(false, false, true))).toBe("provider_not_configured");
    expect(startBlockedReason(job({ type: "card" }), env(true, true, true))).toBe("budget_exhausted");
  });

  test("quotaHold returns a running job to the queue without spending an attempt", () => {
    const running = transition(newJob("card", "card:c", {}, "p1", NOW_ISO), { type: "start", leaseMs: 1000 }, NOW);
    expect(transition(running, { type: "quotaHold" }, NOW)).toMatchObject({
      state: "queued", attempts: 0, leaseUntil: null, error: null, blockedReason: "quota_exhausted",
    });
  });

  test("the quota hold lasts 30 minutes", () => {
    expect(QUOTA_HOLD_MS).toBe(30 * 60_000);
  });
});
