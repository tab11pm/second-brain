import { SbError, type SerializedError } from "@second-brain/plugin-sdk";
import type { JobRow } from "../rows";

export type JobEvent =
  | { type: "start"; leaseMs: number }
  | { type: "succeed" }
  | { type: "fail"; error: SerializedError }
  | { type: "cancel" }
  | { type: "manualRetry" }
  | { type: "leaseExpired" }
  | { type: "wake" }
  | { type: "quotaHold" };

export const RETRY_POLICY = { baseMs: 2_000, maxMs: 300_000, maxAttempts: 5 };
// A provider's subscription limit stops card jobs for this long; imports keep running.
export const QUOTA_HOLD_MS = 30 * 60_000;

// Exported for tests only; with maxAttempts=5 the cap is unreachable via transition().
export function backoffMs(attempts: number): number {
  return Math.min(RETRY_POLICY.baseMs * 2 ** (attempts - 1), RETRY_POLICY.maxMs);
}

// Pure: returns a new JobRow, never mutates the input.
export function transition(job: JobRow, ev: JobEvent, now: Date): JobRow {
  const at = now.toISOString();
  switch (job.state) {
    case "queued":
      if (ev.type === "start") {
        const leaseUntil = new Date(now.getTime() + ev.leaseMs).toISOString();
        return { ...job, state: "running", attempts: job.attempts + 1, leaseUntil, blockedReason: null, updatedAt: at };
      }
      if (ev.type === "cancel") return { ...job, state: "cancelled", updatedAt: at };
      break;
    case "running":
      if (ev.type === "succeed") return { ...job, state: "succeeded", leaseUntil: null, error: null, updatedAt: at };
      if (ev.type === "fail") {
        const retry = ev.error.retryable && job.attempts < RETRY_POLICY.maxAttempts;
        const nextAttemptAt = retry ? new Date(now.getTime() + backoffMs(job.attempts)).toISOString() : null;
        return {
          ...job,
          state: retry ? "retry_wait" : "failed",
          leaseUntil: null,
          nextAttemptAt,
          error: ev.error,
          updatedAt: at,
        };
      }
      if (ev.type === "cancel") return { ...job, state: "cancelled", leaseUntil: null, updatedAt: at };
      if (ev.type === "leaseExpired") return { ...job, state: "queued", leaseUntil: null, updatedAt: at };
      // The attempt did not count: the provider refused before the work could run.
      if (ev.type === "quotaHold") {
        return { ...job, state: "queued", attempts: job.attempts - 1, leaseUntil: null, error: null, blockedReason: "quota_exhausted", updatedAt: at };
      }
      break;
    case "retry_wait":
      if (ev.type === "wake") {
        if (!job.nextAttemptAt || Date.parse(job.nextAttemptAt) > now.getTime()) return { ...job };
        return { ...job, state: "queued", nextAttemptAt: null, updatedAt: at };
      }
      if (ev.type === "cancel") return { ...job, state: "cancelled", nextAttemptAt: null, updatedAt: at };
      break;
    case "failed":
      if (ev.type === "manualRetry") {
        return { ...job, state: "queued", attempts: 0, nextAttemptAt: null, error: null, updatedAt: at };
      }
      if (ev.type === "cancel") return { ...job, state: "cancelled", updatedAt: at };
      break;
  }
  throw new SbError({
    code: "invalid_transition",
    message: `invalid_transition: cannot apply "${ev.type}" in state "${job.state}"`,
    retryable: false,
  });
}

export function startBlockedReason(
  job: JobRow,
  env: { providerConfigured: boolean; budgetExhausted: boolean; quotaHeld: boolean },
): JobRow["blockedReason"] {
  if (job.type !== "card") return null;
  if (!env.providerConfigured) return "provider_not_configured";
  if (env.budgetExhausted) return "budget_exhausted";
  if (env.quotaHeld) return "quota_exhausted";
  return null;
}
