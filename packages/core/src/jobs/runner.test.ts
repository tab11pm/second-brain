import { SbError } from "@second-brain/plugin-sdk";
import { describe, expect, test, vi } from "vitest";
import { newJob } from "../import/schedule";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";
import { createRunner, type RunnerOptions } from "./runner";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const READY = { paused: false, providerConfigured: true, budgetExhausted: false };

function job(id: string, type: JobRow["type"], createdAt = NOW_ISO, over: Partial<JobRow> = {}): JobRow {
  return { ...newJob(type, `${type}:${id}`, {}, "p1", createdAt), id, ...over };
}

async function setup(jobs: JobRow[]): Promise<Repository> {
  const repo = createMemoryRepository();
  await repo.write(async (tx) => {
    for (const j of jobs) await tx.put("jobs", j);
  });
  return repo;
}

function runner(repo: Repository, o: Partial<Omit<RunnerOptions, "env">> & { env?: Partial<typeof READY> } = {}) {
  return createRunner({
    repo,
    now: () => NOW,
    concurrency: { import: 1, card: 1 },
    handlers: { import: async () => {}, card: async () => {} },
    onChange: () => {},
    ...o,
    env: async () => ({ ...READY, ...o.env }),
  });
}

describe("createRunner", () => {
  test("paused queue starts nothing", async () => {
    const repo = await setup([job("j1", "card")]);
    const card = vi.fn(async () => {});

    await runner(repo, { env: { paused: true }, handlers: { import: async () => {}, card } }).tick();

    expect(card).not.toHaveBeenCalled();
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued", attempts: 0 });
  });

  test("card jobs wait with provider_not_configured and keep attempts 0", async () => {
    const repo = await setup([job("j1", "card")]);
    const card = vi.fn(async () => {});

    await runner(repo, { env: { providerConfigured: false }, handlers: { import: async () => {}, card } }).tick();

    expect(card).not.toHaveBeenCalled();
    expect((await repo.dump()).jobs[0]).toMatchObject({
      state: "queued",
      attempts: 0,
      blockedReason: "provider_not_configured",
    });

    await runner(repo, { handlers: { import: async () => {}, card } }).tick();

    expect(card).toHaveBeenCalledTimes(1);
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "succeeded", blockedReason: null });
  });

  test("concurrency 1 runs one card job at a time", async () => {
    const repo = await setup([
      job("j1", "card", "2026-11-11T09:00:00.000Z"),
      job("j2", "card", "2026-11-11T09:01:00.000Z"),
    ]);
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const r = runner(repo, {
      handlers: {
        import: async () => {},
        card: async (j) => {
          started.push(j.id);
          await gate;
        },
      },
    });

    const first = r.tick();
    await vi.waitFor(() => expect(started).toEqual(["j1"]));
    release();
    await first;
    await r.tick();

    expect(started).toEqual(["j1", "j2"]);
  });

  test("expired lease is requeued", async () => {
    const repo = await setup([
      job("j1", "card", NOW_ISO, {
        state: "running",
        attempts: 1,
        leaseUntil: "2026-11-11T09:59:00.000Z",
      }),
    ]);

    await runner(repo, { env: { paused: true } }).tick();

    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued", attempts: 1, leaseUntil: null });
  });

  test("retry_wait wakes only when its time has come", async () => {
    const repo = await setup([
      job("due", "card", "2026-11-11T09:00:00.000Z", {
        state: "retry_wait",
        attempts: 1,
        nextAttemptAt: "2026-11-11T09:59:00.000Z",
      }),
      job("later", "card", "2026-11-11T09:01:00.000Z", {
        state: "retry_wait",
        attempts: 1,
        nextAttemptAt: "2026-11-11T10:05:00.000Z",
      }),
    ]);

    await runner(repo, { env: { paused: true } }).tick();

    const jobs = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(jobs).toEqual({ due: "queued", later: "retry_wait" });
  });

  test("cancelRunning aborts signal and marks cancelled", async () => {
    const repo = await setup([job("j1", "card")]);
    const started: string[] = [];
    let aborted = false;
    const onChange = vi.fn();
    const r = runner(repo, {
      onChange,
      handlers: {
        import: async () => {},
        card: (j, signal) => {
          started.push(j.id);
          return new Promise<void>((_, reject) =>
            signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("aborted"));
            }),
          );
        },
      },
    });

    const tick = r.tick();
    await vi.waitFor(() => expect(started).toEqual(["j1"]));
    r.cancelRunning();
    await tick;

    expect(aborted).toBe(true);
    const [stored] = (await repo.dump()).jobs;
    expect(stored).toMatchObject({ state: "cancelled", error: null });
    expect(onChange).toHaveBeenCalledWith("j1");
  });

  test("retryable handler error schedules a retry, other errors fail the job", async () => {
    const repo = await setup([
      job("retry", "card", "2026-11-11T09:00:00.000Z"),
      job("fail", "card", "2026-11-11T09:01:00.000Z"),
    ]);
    const r = runner(repo, {
      concurrency: { import: 1, card: 2 },
      handlers: {
        import: async () => {},
        card: async (j) => {
          if (j.id === "retry") throw new SbError({ code: "net", message: "timeout", retryable: true });
          throw new Error("boom");
        },
      },
    });

    await r.tick();

    const jobs = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j]));
    expect(jobs.retry).toMatchObject({
      state: "retry_wait",
      attempts: 1,
      nextAttemptAt: "2026-11-11T10:00:02.000Z",
      error: { code: "net", retryable: true },
    });
    expect(jobs.fail).toMatchObject({ state: "failed", error: { code: "internal", retryable: false } });
  });
});
