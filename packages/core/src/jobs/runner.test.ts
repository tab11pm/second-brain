import { SbError } from "@second-brain/plugin-sdk";
import { describe, expect, test, vi } from "vitest";
import { newJob } from "../import/schedule";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";
import { QUOTA_HOLD_MS } from "./machine";
import { toJobDto } from "../core/queue";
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

  test("quiesce waits for an in-flight handler and suspends new ticks", async () => {
    const repo = await setup([job("j1", "import")]);
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const r = runner(repo, { handlers: { import: async () => {
      started();
      await gate;
      await repo.write((tx) => tx.put("settings", { id: "late-write", value: true }));
    }, card: async () => {} } });
    const tick = r.tick();
    await entered;
    let finished = false;
    const quiesce = r.quiesce().then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    await r.tick();
    release();
    await Promise.all([tick, quiesce]);
    expect(await repo.read((tx) => tx.get("settings", "late-write"))).toEqual({ id: "late-write", value: true });
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "cancelled" });
    r.resume();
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

  test("the safe details of a card error survive storage and the job DTO", async () => {
    // A plugin bundles its own SDK, so its SbError is not an instance of this one.
    class PluginSbError extends Error {
      readonly code = "invalid_output";
      readonly retryable = true;
      readonly details = { reason: "schema", paths: ["cards.0.atoms.0.type"] };
      constructor() {
        super("invalid_output");
        this.name = "SbError";
      }
    }
    const repo = await setup([job("bad", "card", "2026-11-11T09:00:00.000Z")]);
    const r = runner(repo, {
      concurrency: { import: 1, card: 1 },
      handlers: {
        import: async () => {},
        card: async () => {
          throw new PluginSbError();
        },
      },
    });

    await r.tick();

    const stored = (await repo.dump()).jobs.find((j) => j.id === "bad")!;
    expect(stored.error).toEqual({
      code: "invalid_output",
      message: "invalid_output",
      retryable: true,
      details: { reason: "schema", paths: ["cards.0.atoms.0.type"] },
    });
    expect(toJobDto(stored).error?.details).toEqual({ reason: "schema", paths: ["cards.0.atoms.0.type"] });
  });
});

describe("independent lanes", () => {
  const gate = () => {
    let open!: () => void;
    const wait = new Promise<void>((resolve) => (open = resolve));
    return { wait, open };
  };

  test("a long card does not hold up imports", async () => {
    const repo = await setup([
      job("c1", "card"),
      job("i1", "import", "2026-11-11T09:00:00.000Z"),
      job("i2", "import", "2026-11-11T09:01:00.000Z"),
      job("i3", "import", "2026-11-11T09:02:00.000Z"),
    ]);
    const card = gate();
    const imported: string[] = [];
    const r = runner(repo, {
      handlers: {
        import: async (j) => {
          imported.push(j.id);
        },
        card: () => card.wait,
      },
    });

    const cards = r.tick("card");
    await r.tick("import");
    await r.tick("import");
    await r.tick("import");

    expect(imported).toEqual(["i1", "i2", "i3"]);
    const states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(states).toMatchObject({ c1: "running", i1: "succeeded", i2: "succeeded", i3: "succeeded" });
    card.open();
    await cards;
    expect((await repo.dump()).jobs.find((j) => j.id === "c1")).toMatchObject({ state: "succeeded" });
  });

  test("a long import does not delay cards", async () => {
    const repo = await setup([job("i1", "import"), job("c1", "card", "2026-11-11T09:00:00.000Z"), job("c2", "card", "2026-11-11T09:01:00.000Z")]);
    const imp = gate();
    const cardsRun: string[] = [];
    const r = runner(repo, {
      handlers: {
        import: () => imp.wait,
        card: async (j) => {
          cardsRun.push(j.id);
        },
      },
    });

    const imports = r.tick("import");
    await r.tick("card");
    await r.tick("card");

    expect(cardsRun).toEqual(["c1", "c2"]);
    expect((await repo.dump()).jobs.find((j) => j.id === "i1")).toMatchObject({ state: "running" });
    imp.open();
    await imports;
  });

  test("tick() waits for both lanes, tick(type) runs only its lane", async () => {
    const repo = await setup([job("c1", "card"), job("i1", "import")]);
    const card = gate();
    const imported: string[] = [];
    const cardsRun: string[] = [];
    const r = runner(repo, {
      handlers: {
        import: async (j) => {
          imported.push(j.id);
        },
        card: async (j) => {
          cardsRun.push(j.id);
          await card.wait;
        },
      },
    });

    let settled = false;
    const both = r.tick().then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(cardsRun).toEqual(["c1"]));
    expect(imported).toEqual(["i1"]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    card.open();
    await both;
    expect(settled).toBe(true);
  });

  test("a lane's tick wakes only its own expired leases and retries", async () => {
    const repo = await setup([
      job("ie", "import", NOW_ISO, { state: "running", attempts: 1, leaseUntil: "2026-11-11T09:59:00.000Z" }),
      job("ce", "card", NOW_ISO, { state: "running", attempts: 1, leaseUntil: "2026-11-11T09:59:00.000Z" }),
      job("ir", "import", "2026-11-11T09:00:00.000Z", { state: "retry_wait", attempts: 1, nextAttemptAt: "2026-11-11T09:59:00.000Z" }),
      job("cr", "card", "2026-11-11T09:00:00.000Z", { state: "retry_wait", attempts: 1, nextAttemptAt: "2026-11-11T09:59:00.000Z" }),
    ]);
    const r = runner(repo, { env: { paused: true } });

    await r.tick("import");
    let states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(states).toEqual({ ie: "queued", ce: "running", ir: "queued", cr: "retry_wait" });

    await r.tick("card");
    states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(states).toEqual({ ie: "queued", ce: "queued", ir: "queued", cr: "queued" });
  });

  test("paused queue starts nothing in either lane", async () => {
    const repo = await setup([job("c1", "card"), job("i1", "import")]);
    const handlers = { import: vi.fn(async () => {}), card: vi.fn(async () => {}) };
    const r = runner(repo, { env: { paused: true }, handlers });

    await r.tick("import");
    await r.tick("card");

    expect(handlers.import).not.toHaveBeenCalled();
    expect(handlers.card).not.toHaveBeenCalled();
  });

  test("cancelRunning cancels a running import and a running card", async () => {
    const repo = await setup([job("c1", "card"), job("i1", "import")]);
    const started: string[] = [];
    const abortable = (id: string) => (_j: JobRow, signal: AbortSignal) => {
      started.push(id);
      return new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    const r = runner(repo, { handlers: { import: abortable("i1"), card: abortable("c1") } });

    const tick = r.tick();
    await vi.waitFor(() => expect(started.sort()).toEqual(["c1", "i1"]));
    r.cancelRunning();
    await tick;

    const states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(states).toEqual({ c1: "cancelled", i1: "cancelled" });
  });

  test("a second cancel does not release the first lane before its cancel write", async () => {
    const repo = await setup([job("c1", "card"), job("i1", "import")]);
    const memory = repo.write.bind(repo);
    let holdNext = false;
    const hold = gate();
    const guarded: Repository = {
      ...repo,
      write: async (fn) => {
        if (holdNext) {
          holdNext = false;
          await hold.wait;
        }
        return memory(fn);
      },
    };
    const cardGate = gate();
    const started: string[] = [];
    const r = runner(guarded, {
      handlers: {
        import: (_j, signal) => {
          started.push("i1");
          return new Promise<void>((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
        },
        card: async (_j, signal) => {
          started.push("c1");
          await cardGate.wait;
          if (signal.aborted) throw new Error("aborted");
        },
      },
    });

    const imports = r.tick("import");
    await vi.waitFor(() => expect(started).toEqual(["i1"]));
    holdNext = true;
    r.cancelRunning();
    // The first lane's cancel write is now held. Let its handler's controller be released before the second cancel.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const cards = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["i1", "c1"]));
    r.cancelRunning();
    cardGate.open();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await repo.dump()).jobs.find((j) => j.id === "i1")).toMatchObject({ state: "running" });

    hold.open();
    await Promise.all([imports, cards]);

    const states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.id, j.state]));
    expect(states).toEqual({ c1: "cancelled", i1: "cancelled" });
  });

  test("quiesce waits for both lanes and a later resume starts both again", async () => {
    const repo = await setup([job("c1", "card"), job("i1", "import")]);
    const imp = gate();
    const card = gate();
    const r = runner(repo, {
      handlers: {
        import: () => imp.wait,
        card: () => card.wait,
      },
    });
    const tick = r.tick();
    await vi.waitFor(async () => expect((await repo.dump()).jobs.every((j) => j.state === "running")).toBe(true));

    let finished = false;
    const quiesce = r.quiesce().then(() => {
      finished = true;
    });
    imp.open();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(false);
    card.open();
    await Promise.all([tick, quiesce]);
    expect(finished).toBe(true);
    expect((await repo.dump()).jobs.map((j) => j.state).sort()).toEqual(["cancelled", "cancelled"]);

    r.resume();
    const cards: string[] = [];
    const fresh = runner(repo, { handlers: { import: async () => {}, card: async (j) => { cards.push(j.id); } } });
    await fresh.tick();
    expect(cards).toEqual([]);
  });

  test("a quota error holds cards for 30 minutes while imports go on", async () => {
    let at = NOW;
    const card = vi.fn(async () => { throw new SbError({ code: "quota_exceeded", message: "", retryable: true }); });
    const importJob = vi.fn(async () => {});
    const repo = await setup([job("c1", "card"), job("c2", "card")]);
    const r = runner(repo, { now: () => at, handlers: { import: importJob, card } });
    await r.tick("card");
    await r.tick("card");
    expect(card).toHaveBeenCalledTimes(1);
    expect((await repo.dump()).jobs.map((j) => j.blockedReason)).toEqual(["quota_exhausted", "quota_exhausted"]);
    await repo.write((tx) => tx.put("jobs", job("i1", "import")));
    await r.tick("import");
    expect(importJob).toHaveBeenCalledTimes(1);
    at = new Date(NOW.getTime() + QUOTA_HOLD_MS);
    await r.tick("card");
    expect(card).toHaveBeenCalledTimes(2);
  });

  test("clearQuotaHold lets the next tick start a card", async () => {
    const card = vi.fn(async () => { throw new SbError({ code: "quota_exceeded", message: "", retryable: true }); });
    const repo = await setup([job("c1", "card")]);
    const r = runner(repo, { handlers: { import: async () => {}, card } });
    await r.tick("card");
    r.clearQuotaHold();
    await r.tick("card");
    expect(card).toHaveBeenCalledTimes(2);
  });

  test("stale blocked reasons are cleared when cards can run", async () => {
    const repo = await setup([
      job("c1", "card", NOW_ISO, { blockedReason: "quota_exhausted" }),
      job("c2", "card", NOW_ISO, { blockedReason: "quota_exhausted" }),
    ]);
    await runner(repo, { handlers: { import: async () => {}, card: async () => {} } }).tick("card");
    expect((await repo.dump()).jobs.map((j) => j.blockedReason)).toEqual([null, null]);
  });

  test("a job cancelled while running stays cancelled when its quota error arrives, and the hold still starts", async () => {
    const repo = await setup([job("c1", "card"), job("c2", "card")]);
    const card = vi.fn(async () => {
      r.cancelRunning();
      throw new SbError({ code: "quota_exceeded", message: "", retryable: true });
    });
    const r = runner(repo, { handlers: { import: async () => {}, card } });
    await r.tick("card");
    const jobs = (await repo.dump()).jobs;
    expect(jobs.find((j) => j.id === "c1")).toMatchObject({ state: "cancelled" });
    expect(jobs.find((j) => j.id === "c2")).toMatchObject({ state: "queued", blockedReason: null });
    await r.tick("card");
    expect(card).toHaveBeenCalledTimes(1);
  });

  test("a card tick starts one job per free slot, and a freed slot takes the next job", async () => {
    const repo = await setup([1, 2, 3, 4, 5].map((n) => job(`c${n}`, "card", `2026-11-11T09:0${n}:00.000Z`)));
    const gates = new Map(["c1", "c2", "c3", "c4"].map((id) => [id, gate()]));
    const started: string[] = [];
    const running = new Set<string>();
    const r = runner(repo, {
      concurrency: { import: 1, card: 3 },
      handlers: {
        import: async () => {},
        card: async (j) => {
          started.push(j.id);
          running.add(j.id);
          await gates.get(j.id)!.wait;
          running.delete(j.id);
        },
      },
    });

    const first = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1", "c2", "c3"]));
    expect(running.size).toBe(3);

    gates.get("c1")!.open();
    await vi.waitFor(async () => expect((await repo.dump()).jobs.find((j) => j.id === "c1")).toMatchObject({ state: "succeeded" }));
    const second = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1", "c2", "c3", "c4"]));
    expect(running).toEqual(new Set(["c2", "c3", "c4"]));

    gates.get("c2")!.open();
    gates.get("c3")!.open();
    gates.get("c4")!.open();
    await Promise.all([first, second]);
  });

  test("quiesce waits for every card running in a slot and leaves none running", async () => {
    const repo = await setup([job("c1", "card"), job("c2", "card", "2026-11-11T09:01:00.000Z"), job("c3", "card", "2026-11-11T09:02:00.000Z")]);
    const gates = new Map(["c1", "c2", "c3"].map((id) => [id, gate()]));
    const r = runner(repo, {
      concurrency: { import: 1, card: 3 },
      handlers: { import: async () => {}, card: (j) => gates.get(j.id)!.wait },
    });

    const tick = r.tick("card");
    await vi.waitFor(async () => expect((await repo.dump()).jobs.every((j) => j.state === "running")).toBe(true));

    let finished = false;
    const quiesce = r.quiesce().then(() => {
      finished = true;
    });
    gates.get("c1")!.open();
    gates.get("c2")!.open();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(finished).toBe(false);
    gates.get("c3")!.open();
    await Promise.all([tick, quiesce]);

    expect(finished).toBe(true);
    expect((await repo.dump()).jobs.map((j) => j.state).sort()).toEqual(["cancelled", "cancelled", "cancelled"]);
  });

  test("a lower card limit cancels nothing and starts no card until fewer than the limit run", async () => {
    const repo = await setup([1, 2, 3, 4].map((n) => job(`c${n}`, "card", `2026-11-11T09:0${n}:00.000Z`)));
    const gates = new Map(["c1", "c2", "c3", "c4"].map((id) => [id, gate()]));
    const started: string[] = [];
    const aborted: string[] = [];
    let limit = 3;
    const r = createRunner({
      repo,
      now: () => NOW,
      concurrency: { import: 1, card: 3 },
      handlers: {
        import: async () => {},
        card: async (j, signal) => {
          started.push(j.id);
          await gates.get(j.id)!.wait;
          if (signal.aborted) aborted.push(j.id);
        },
      },
      onChange: () => {},
      env: async () => ({ ...READY, cardConcurrency: limit }),
    });
    const stateOf = async (id: string) => (await repo.dump()).jobs.find((j) => j.id === id)?.state;

    const first = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1", "c2", "c3"]));
    limit = 1;
    gates.get("c1")!.open();
    await vi.waitFor(async () => expect(await stateOf("c1")).toBe("succeeded"));

    // c2 and c3 still run above the new limit: nothing new starts, and the tick waits for both.
    const second = r.tick("card");
    let secondDone = false;
    void second.then(() => {
      secondDone = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(started).toEqual(["c1", "c2", "c3"]);
    gates.get("c2")!.open();
    await vi.waitFor(async () => expect(await stateOf("c2")).toBe("succeeded"));
    expect(secondDone).toBe(false);

    const third = r.tick("card");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(started).toEqual(["c1", "c2", "c3"]);
    gates.get("c3")!.open();
    await Promise.all([first, second, third]);
    expect(aborted).toEqual([]);

    const fourth = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1", "c2", "c3", "c4"]));
    gates.get("c4")!.open();
    await fourth;
  });

  test("a higher card limit takes effect at the next passes, once a running card finishes", async () => {
    const repo = await setup([1, 2, 3, 4].map((n) => job(`c${n}`, "card", `2026-11-11T09:0${n}:00.000Z`)));
    const gates = new Map(["c1", "c2", "c3", "c4"].map((id) => [id, gate()]));
    const started: string[] = [];
    const running = new Set<string>();
    let limit = 1;
    const r = createRunner({
      repo,
      now: () => NOW,
      concurrency: { import: 1, card: 1 },
      handlers: {
        import: async () => {},
        card: async (j) => {
          started.push(j.id);
          running.add(j.id);
          await gates.get(j.id)!.wait;
          running.delete(j.id);
        },
      },
      onChange: () => {},
      env: async () => ({ ...READY, cardConcurrency: limit }),
    });

    const first = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1"]));
    limit = 3;
    gates.get("c1")!.open();
    await first;

    const second = r.tick("card");
    await vi.waitFor(() => expect(started).toEqual(["c1", "c2"]));
    const third = r.tick("card");
    await vi.waitFor(() => expect(started).toHaveLength(4));
    expect(running).toEqual(new Set(["c2", "c3", "c4"]));

    gates.get("c2")!.open();
    gates.get("c3")!.open();
    gates.get("c4")!.open();
    await Promise.all([second, third]);
  });
});
