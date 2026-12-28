import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { CoreStatus } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../testing/fake-core";
import { WorkSummary } from "../layout/WorkSummary";
import { BackgroundSounds } from "./BackgroundSounds";

// The menu's WorkSummary polls the status every 2 s; BackgroundSounds shares that query.
const POLL_MS = 2000;

let status: CoreStatus;
let voices: string[];
let listJobs: Mock;

const base = (): CoreStatus => ({
  paused: false,
  providerConfigured: true,
  jobCounts: { queued: 0, running: 0, succeeded: 100, retry_wait: 0, failed: 0, cancelled: 0 },
  jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 1, sessions: 10, messages: 500, cards: 50 },
});

// Sets the next status the poll will read; `jobs` and `counts` patch the base.
function set(patch: Partial<Omit<CoreStatus, "jobCounts" | "counts">> & { jobs?: Partial<CoreStatus["jobCounts"]>; counts?: Partial<CoreStatus["counts"]> } = {}) {
  const b = base();
  status = { ...b, ...patch, jobCounts: { ...b.jobCounts, ...patch.jobs }, counts: { ...b.counts, ...patch.counts } };
}

// Timers and the poll's promises run together, so a poll is never deduplicated by one still in flight.
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// The poll, then the scheduler's tap window: a voice plays a few ms after the status it came from.
async function poll() {
  await tick(POLL_MS);
  await tick(50);
}

beforeEach(() => {
  vi.useFakeTimers();
  voices = [];
  set();
  // The queue summary is the only status source: the job list is never read here.
  listJobs = vi.fn(async () => {
    throw new Error("BackgroundSounds must not read the job list");
  }) as Mock;
  const core = createFakeCore({ getStatus: async () => status, listJobs: listJobs as never });
  renderWithApp(
    <>
      <WorkSummary />
      <BackgroundSounds />
    </>,
    { core, simulator: null, sounds: { play: (v) => voices.push(v) } },
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("BackgroundSounds", () => {
  it("reads the status summary and never the job list", async () => {
    set({ jobs: { running: 2, queued: 3 } });
    await poll();
    set({ jobs: { succeeded: 105 }, counts: { messages: 600 } });
    await poll();
    expect(listJobs).not.toHaveBeenCalled();
    expect(voices).toEqual(["done"]);
  });

  it("the first load is silent, even with work in it", async () => {
    set({ jobs: { running: 2, queued: 3 } });
    await tick(10);
    expect(voices).toEqual([]);
  });

  it("imports done while cards wait for the model sound stage", async () => {
    set({ jobs: { running: 2 } });
    await poll();
    set({ jobs: { queued: 2, succeeded: 102 }, blockedCount: 2, counts: { cards: 60 } });
    await poll();
    expect(voices).toEqual(["stage"]);
  });

  it("a routine sync that finishes sessions with nothing new is silent", async () => {
    await tick(10);
    set({ jobs: { running: 3 } });
    await poll();
    set({ jobs: { succeeded: 103 } });
    await poll();
    expect(voices).toEqual([]);
  });

  it("paused is silent, and so is the moment it is paused", async () => {
    set({ jobs: { running: 2 } });
    await tick(10);
    set({ paused: true, jobs: { queued: 4 } });
    await poll();
    set({ paused: true, jobs: { succeeded: 104 }, counts: { messages: 600 } });
    await poll();
    expect(voices).toEqual([]);
  });

  it("a hidden window is silent", async () => {
    set({ jobs: { running: 2 } });
    await tick(10);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    set({ jobs: { succeeded: 102 }, counts: { messages: 600 } });
    await poll();
    visibility.mockRestore();
    expect(voices).toEqual([]);
  });

  it("at most one sound per 10 s, however many stretches end", async () => {
    set({ jobs: { running: 1 } });
    await poll();
    set({ jobs: { succeeded: 102 }, counts: { messages: 520 } });
    await poll();
    set({ jobs: { running: 1 } });
    await poll();
    set({ jobs: { succeeded: 103 }, counts: { messages: 540 } });
    await poll();
    expect(voices).toEqual(["done"]);
  });
});
