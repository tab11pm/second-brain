import { toSerializedError } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";
import { startBlockedReason, transition } from "./machine";

const LEASE_MS = 60_000;

export interface RunnerOptions {
  repo: Repository;
  now: () => Date;
  concurrency?: { import: number; card: number };
  handlers: {
    import: (j: JobRow, s: AbortSignal) => Promise<void>;
    card: (j: JobRow, s: AbortSignal) => Promise<void>;
  };
  env: () => Promise<{ paused: boolean; providerConfigured: boolean; budgetExhausted: boolean }>;
  onChange: (jobId: string) => void;
}

export interface Runner {
  tick(): Promise<void>;
  cancelRunning(): void;
}

export function createRunner(o: RunnerOptions): Runner {
  const { repo } = o;
  const concurrency = o.concurrency ?? { import: 1, card: 1 };
  const controllers = new Map<string, AbortController>();
  let inFlight: Promise<void> | null = null;
  let cancelling: Promise<void> = Promise.resolve();

  async function run(): Promise<void> {
    // Expired leases and due retries. A job this runner is executing is never treated as expired.
    const now = o.now();
    const woken = await repo.write(async (tx) => {
      const out: JobRow[] = [];
      for (const job of await tx.all("jobs", { state: "running" })) {
        const expired = job.leaseUntil === null || Date.parse(job.leaseUntil) < now.getTime();
        if (expired && !controllers.has(job.id)) out.push(transition(job, { type: "leaseExpired" }, now));
      }
      for (const job of await tx.all("jobs", { state: "retry_wait" })) {
        const next = transition(job, { type: "wake" }, now);
        if (next.state !== job.state) out.push(next);
      }
      for (const job of out) await tx.put("jobs", job);
      return out;
    });
    woken.forEach((job) => o.onChange(job.id));

    const env = await o.env();
    if (env.paused) return;

    // Starts queued jobs in createdAt order, within the concurrency limits. Blocked jobs keep their attempts.
    const { started, blocked } = await repo.write(async (tx) => {
      const running = await tx.all("jobs", { state: "running" });
      const count = { import: 0, card: 0 };
      for (const job of running) count[job.type] += 1;
      const queued = (await tx.all("jobs", { state: "queued" })).sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      );
      const started: JobRow[] = [];
      const blocked: JobRow[] = [];
      for (const job of queued) {
        if (count[job.type] >= concurrency[job.type]) continue;
        const reason = startBlockedReason(job, env);
        if (reason) {
          if (job.blockedReason !== reason) {
            const next = { ...job, blockedReason: reason };
            await tx.put("jobs", next);
            blocked.push(next);
          }
          continue;
        }
        const next = transition(job, { type: "start", leaseMs: LEASE_MS }, o.now());
        await tx.put("jobs", next);
        count[job.type] += 1;
        started.push(next);
      }
      return { started, blocked };
    });
    blocked.forEach((job) => o.onChange(job.id));
    started.forEach((job) => o.onChange(job.id));

    const runs = started.map((job) => {
      const controller = new AbortController();
      controllers.set(job.id, controller);
      return { job, result: (async () => o.handlers[job.type](job, controller.signal))() };
    });
    const results = await Promise.allSettled(runs.map((r) => r.result));
    runs.forEach((r) => controllers.delete(r.job.id));
    // Waits for cancel writes so they land before the settle writes below.
    await cancelling;

    // A job cancelled while it ran is already in its final state, so only running jobs are settled.
    const settled = await repo.write(async (tx) => {
      const out: JobRow[] = [];
      for (const [i, { job }] of runs.entries()) {
        const current = await tx.get("jobs", job.id);
        if (current?.state !== "running") continue;
        const outcome = results[i]!;
        const event =
          outcome.status === "fulfilled"
            ? { type: "succeed" as const }
            : { type: "fail" as const, error: toSerializedError(outcome.reason) };
        const next = transition(current, event, o.now());
        await tx.put("jobs", next);
        out.push(next);
      }
      return out;
    });
    settled.forEach((job) => o.onChange(job.id));
  }

  return {
    tick() {
      inFlight ??= run().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    cancelRunning() {
      const ids = [...controllers.keys()];
      for (const controller of controllers.values()) controller.abort();
      if (ids.length === 0) return;
      // Queued at once, so the writes keep their order ahead of the settle writes.
      cancelling = repo
        .write(async (tx) => {
          const out: JobRow[] = [];
          for (const id of ids) {
            const current = await tx.get("jobs", id);
            if (current?.state !== "running") continue;
            const next = transition(current, { type: "cancel" }, o.now());
            await tx.put("jobs", next);
            out.push(next);
          }
          return out;
        })
        .then((cancelled) => cancelled.forEach((job) => o.onChange(job.id)));
    },
  };
}
