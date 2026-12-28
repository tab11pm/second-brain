import { toSerializedError } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";
import { QUOTA_HOLD_MS, startBlockedReason, transition, type JobEvent } from "./machine";

const LEASE_MS = 60_000;

type JobType = JobRow["type"];
const LANES: readonly JobType[] = ["import", "card"];

export interface RunnerOptions {
  repo: Repository;
  now: () => Date;
  concurrency?: { import: number; card: number };
  handlers: {
    import: (j: JobRow, s: AbortSignal) => Promise<void>;
    card: (j: JobRow, s: AbortSignal) => Promise<void>;
  };
  env: () => Promise<{ paused: boolean; providerConfigured: boolean; budgetExhausted: boolean; cardConcurrency?: number }>;
  onChange: (jobId: string) => void;
}

export interface Runner {
  // Without a type both lanes run; the call resolves when every job they are running is done.
  tick(type?: JobType): Promise<void>;
  cancelRunning(): void;
  quiesce(): Promise<void>;
  resume(): void;
  clearQuotaHold(): void;
}

// Not instanceof: an external plugin bundles its own SbError class.
const quotaExceeded = (e: unknown) => toSerializedError(e).code === "quota_exceeded";

interface Lane {
  // One entry per slot, grown when the limit rises; null while the slot is idle.
  inFlight: (Promise<void> | null)[];
  // How many slots may start a job; the card limit comes from the saved settings.
  limit: number;
  // Cancel writes of this lane, each chained behind the previous one.
  cancelling: Promise<void>;
}

// Waits for every promise, then rethrows the first failure, so no lane is left running behind a failed one.
async function settleAll(list: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(list);
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

export function createRunner(o: RunnerOptions): Runner {
  const { repo } = o;
  const concurrency = o.concurrency ?? { import: 1, card: 1 };
  const controllers = new Map<string, { type: JobType; controller: AbortController }>();
  const lanes: Record<JobType, Lane> = {
    import: { inFlight: new Array<Promise<void> | null>(concurrency.import).fill(null), limit: concurrency.import, cancelling: Promise.resolve() },
    card: { inFlight: new Array<Promise<void> | null>(concurrency.card).fill(null), limit: concurrency.card, cancelling: Promise.resolve() },
  };
  let suspended = false;
  // Kept in memory on purpose: after a restart the card lane may try once more.
  let quotaHoldUntil: number | null = null;
  const quotaHeld = () => quotaHoldUntil !== null && o.now().getTime() < quotaHoldUntil;

  // One pass of one lane: its own leases and retries, then at most one of its queued jobs, if it has a free slot.
  async function run(type: JobType): Promise<void> {
    const lane = lanes[type];
    // Expired leases and due retries. A job this runner is executing is never treated as expired.
    const now = o.now();
    const woken = await repo.write(async (tx) => {
      const out: JobRow[] = [];
      for (const job of await tx.all("jobs", { state: "running", type })) {
        const expired = job.leaseUntil === null || Date.parse(job.leaseUntil) < now.getTime();
        if (expired && !controllers.has(job.id)) out.push(transition(job, { type: "leaseExpired" }, now));
      }
      for (const job of await tx.all("jobs", { state: "retry_wait", type })) {
        const next = transition(job, { type: "wake" }, now);
        if (next.state !== job.state) out.push(next);
      }
      for (const job of out) await tx.put("jobs", job);
      return out;
    });
    woken.forEach((job) => o.onChange(job.id));
    if (suspended) return;

    const env = await o.env();
    // Read before the start check below, so this pass already uses the saved limit. Lowering it cancels nothing.
    if (type === "card" && env.cardConcurrency !== undefined) lane.limit = env.cardConcurrency;
    if (suspended || env.paused) return;

    // Starts one queued job of this lane, in createdAt order. Blocked jobs keep their attempts.
    const blockEnv = { ...env, quotaHeld: quotaHeld() };
    const { started, blocked } = await repo.write(async (tx) => {
      let busy = (await tx.all("jobs", { state: "running", type })).length;
      const queued = await tx.all("jobs", { state: "queued", type });
      queued.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      const started: JobRow[] = [];
      const blocked: JobRow[] = [];
      for (const job of queued) {
        const reason = startBlockedReason(job, blockEnv);
        // A reason that no longer holds (a lifted hold, a new budget) is cleared in the same write.
        // One start per pass: the other free slots are filled by their own passes from tick.
        if (reason || busy >= lane.limit || started.length > 0) {
          if (job.blockedReason !== reason) {
            const next = { ...job, blockedReason: reason };
            await tx.put("jobs", next);
            blocked.push(next);
          }
          continue;
        }
        const next = transition(job, { type: "start", leaseMs: LEASE_MS }, o.now());
        await tx.put("jobs", next);
        busy += 1;
        started.push(next);
      }
      return { started, blocked };
    });
    blocked.forEach((job) => o.onChange(job.id));
    started.forEach((job) => o.onChange(job.id));

    if (suspended) {
      await repo.write(async (tx) => {
        for (const job of started) {
          const current = await tx.get("jobs", job.id);
          if (current?.state === "running") await tx.put("jobs", transition(current, { type: "cancel" }, o.now()));
        }
      });
      return;
    }

    const runs = started.map((job) => {
      const controller = new AbortController();
      controllers.set(job.id, { type, controller });
      return { job, result: (async () => o.handlers[type](job, controller.signal))() };
    });
    const results = await Promise.allSettled(runs.map((r) => r.result));
    runs.forEach((r) => controllers.delete(r.job.id));
    // Waits for this lane's cancel writes so they land before the settle writes below.
    await lane.cancelling;

    // The hold starts even when the job was cancelled meanwhile; only the job's own state is left alone.
    if (type === "card" && results.some((r) => r.status === "rejected" && quotaExceeded(r.reason))) {
      quotaHoldUntil = o.now().getTime() + QUOTA_HOLD_MS;
    }
    // A job cancelled while it ran is already in its final state, so only running jobs are settled.
    const settled = await repo.write(async (tx) => {
      const out: JobRow[] = [];
      for (const [i, { job }] of runs.entries()) {
        const current = await tx.get("jobs", job.id);
        if (current?.state !== "running") continue;
        const outcome = results[i]!;
        const event: JobEvent =
          outcome.status === "fulfilled"
            ? { type: "succeed" }
            : quotaExceeded(outcome.reason)
              ? { type: "quotaHold" }
              : { type: "fail", error: toSerializedError(outcome.reason) };
        const next = transition(current, event, o.now());
        await tx.put("jobs", next);
        out.push(next);
      }
      return out;
    });
    settled.forEach((job) => o.onChange(job.id));
  }

  function cancelRunning(): void {
    const ids: Record<JobType, string[]> = { import: [], card: [] };
    for (const [id, { type, controller }] of controllers) {
      ids[type].push(id);
      controller.abort();
    }
    for (const type of LANES) {
      if (ids[type].length === 0) continue;
      const lane = lanes[type];
      // Chained behind this lane's earlier cancel write, so a second cancel never releases the first one's settle.
      // Queued at once, so the writes keep their order ahead of the settle writes.
      lane.cancelling = lane.cancelling
        .catch(() => undefined)
        .then(() =>
          repo.write(async (tx) => {
            const out: JobRow[] = [];
            for (const id of ids[type]) {
              const current = await tx.get("jobs", id);
              if (current?.state !== "running") continue;
              const next = transition(current, { type: "cancel" }, o.now());
              await tx.put("jobs", next);
              out.push(next);
            }
            return out;
          }),
        )
        .then((cancelled) => cancelled.forEach((job) => o.onChange(job.id)));
    }
  }

  return {
    tick(type) {
      if (suspended) return Promise.resolve();
      // Each idle slot below the limit gets a pass. Running jobs are awaited even above the limit, after it was lowered.
      const flights = (type ? [type] : LANES).flatMap((t) => {
        const lane = lanes[t];
        // A raised limit reaches the lane at the pass that reads it, so with every slot busy it waits for a card to finish.
        while (lane.inFlight.length < lane.limit) lane.inFlight.push(null);
        lane.inFlight.forEach((_, i) => {
          if (i < lane.limit) {
            lane.inFlight[i] ??= run(t).finally(() => {
              lane.inFlight[i] = null;
            });
          }
        });
        return lane.inFlight.filter((flight): flight is Promise<void> => flight !== null);
      });
      return settleAll(flights);
    },
    cancelRunning,
    async quiesce() {
      suspended = true;
      cancelRunning();
      await settleAll(LANES.flatMap((t) => lanes[t].inFlight.filter((flight): flight is Promise<void> => flight !== null)));
      await settleAll(LANES.map((t) => lanes[t].cancelling));
    },
    resume() {
      suspended = false;
    },
    clearQuotaHold() {
      quotaHoldUntil = null;
    },
  };
}
