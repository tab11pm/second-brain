import { describe, expect, it } from "vitest";
import type { CoreStatus } from "@second-brain/plugin-sdk";
import { WorkWatch } from "./queue";

type Patch = Partial<Omit<CoreStatus, "jobCounts" | "counts">> & {
  jobs?: Partial<CoreStatus["jobCounts"]>;
  counts?: Partial<CoreStatus["counts"]>;
};

// A queue summary; `patch` changes only what a step needs.
function status(patch: Patch = {}): CoreStatus {
  const base: CoreStatus = {
    paused: false,
    providerConfigured: true,
    jobCounts: { queued: 0, running: 0, succeeded: 100, retry_wait: 0, failed: 0, cancelled: 0 },
    jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
    blockedCount: 0,
    lastImportAt: null,
    lastErrors: [],
    counts: { projects: 1, sessions: 10, messages: 500, cards: 50 },
  };
  return {
    ...base,
    ...patch,
    jobCounts: { ...base.jobCounts, ...patch.jobs },
    counts: { ...base.counts, ...patch.counts },
  };
}

describe("WorkWatch", () => {
  it("the first status only sets the baseline: silent even with work in it; work that ends after it sounds", () => {
    const watch = new WorkWatch();
    expect(watch.observe(status({ jobs: { running: 2, queued: 3 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 110 }, counts: { messages: 600 } }))).toBe("done");
  });

  it("work that empties the queue and adds content sounds done", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { queued: 3 } }));
    expect(watch.observe(status({ jobs: { running: 2, queued: 1 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 103 }, counts: { messages: 640 } }))).toBe("done");
  });

  it("imports done while cards wait for a model sounds stage", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { running: 2 } }));
    expect(watch.observe(status({ jobs: { queued: 2, succeeded: 102 }, blockedCount: 2, counts: { cards: 60 } }))).toBe(
      "stage",
    );
  });

  it("work waiting for a retry sounds stage", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { running: 1 } }));
    expect(watch.observe(status({ jobs: { retry_wait: 1, succeeded: 102 }, counts: { cards: 52 } }))).toBe("stage");
  });

  it("a routine sync that finishes one job without new content is silent", () => {
    const watch = new WorkWatch();
    watch.observe(status());
    expect(watch.observe(status({ jobs: { running: 1 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 101 } }))).toBeNull();
  });

  it("a routine sync that finishes many sessions with nothing new is silent", () => {
    const watch = new WorkWatch();
    watch.observe(status());
    expect(watch.observe(status({ jobs: { running: 10 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 110 } }))).toBeNull();
  });

  it("one finished job with new content is still silent (the routine sync case)", () => {
    const watch = new WorkWatch();
    watch.observe(status());
    watch.observe(status({ jobs: { running: 1 } }));
    expect(watch.observe(status({ jobs: { succeeded: 101 }, counts: { messages: 501 } }))).toBeNull();
  });

  it("paused is not finished: silent while paused, and on the transition into pause", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { running: 2 } }));
    expect(watch.observe(status({ paused: true, jobs: { queued: 4 } }))).toBeNull();
    expect(watch.observe(status({ paused: true, jobs: { succeeded: 102 }, counts: { messages: 600 } }))).toBeNull();
  });

  it("after a pause, the work that ends still sounds once", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { running: 2 } }));
    watch.observe(status({ paused: true, jobs: { queued: 2 } }));
    watch.observe(status({ jobs: { running: 1 } }));
    expect(watch.observe(status({ jobs: { succeeded: 103 }, counts: { messages: 600 } }))).toBe("done");
    expect(watch.observe(status({ jobs: { succeeded: 103 }, counts: { messages: 600 } }))).toBeNull();
  });

  it("the sounds come once per stretch of work, not once per poll", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { running: 1 } }));
    expect(watch.observe(status({ jobs: { succeeded: 102 }, counts: { messages: 520 } }))).toBe("done");
    expect(watch.observe(status({ jobs: { succeeded: 102 }, counts: { messages: 520 } }))).toBeNull();
  });
});

// A new import replaces the finished job of its session: succeeded falls, then rises again when it finishes.
describe("WorkWatch with replaced jobs", () => {
  it("three finished sessions replaced and read again end with done, though succeeded ends where it started", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { succeeded: 100 } }));
    expect(watch.observe(status({ jobs: { succeeded: 97, queued: 3 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 98, running: 2 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 100 }, counts: { messages: 540 } }))).toBe("done");
  });

  it("an idle sync that replaces sessions without new content stays silent", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { succeeded: 100 } }));
    expect(watch.observe(status({ jobs: { succeeded: 97, queued: 3 } }))).toBeNull();
    expect(watch.observe(status({ jobs: { succeeded: 100 } }))).toBeNull();
  });

  it("a sync that queues nothing stays silent", () => {
    const watch = new WorkWatch();
    watch.observe(status({ jobs: { succeeded: 100 } }));
    expect(watch.observe(status({ jobs: { succeeded: 100 } }))).toBeNull();
  });
});
