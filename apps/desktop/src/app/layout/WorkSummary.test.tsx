import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreStatus } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../testing/fake-core";
import { WorkSummary } from "./WorkSummary";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const IDLE: CoreStatus = {
  paused: false,
  providerConfigured: true,
  jobCounts: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 },
  jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 0, sessions: 0, messages: 0, cards: 0 },
};

function renderSummary(status: Partial<CoreStatus> | "pending") {
  renderWithApp(<WorkSummary />, {
    route: "/search",
    core: createFakeCore({
      getStatus: () =>
        status === "pending" ? new Promise<CoreStatus>(() => {}) : Promise.resolve({ ...IDLE, ...status }),
    }),
  });
}

// The link's accessible name starts with the screen name; its role=status line holds the state.
async function stateLine(expected: string): Promise<HTMLElement> {
  const link = await screen.findByRole("link", { name: /^Обработка/ });
  await waitFor(() => expect(within(link).getByRole("status").textContent).toBe(expected));
  return within(link).getByRole("status");
}

describe("work summary in the menu", () => {
  it("shows no state line until the status is loaded", async () => {
    renderSummary("pending");
    expect((await stateLine("")).textContent).toBe("");
  });

  it("paused queue says so", async () => {
    renderSummary({ paused: true, jobCounts: { ...IDLE.jobCounts, queued: 4, failed: 2 } });
    expect((await stateLine("На паузе")).textContent).toBe("На паузе");
  });

  it("failed jobs are counted in red", async () => {
    renderSummary({ jobCounts: { ...IDLE.jobCounts, failed: 2 } });
    const line = await stateLine("Ошибок: 2");
    expect(line.textContent).toBe("Ошибок: 2");
    expect(line.className).toContain("text-destructive");
  });

  it("busy queue shows the remaining count", async () => {
    renderSummary({ jobCounts: { ...IDLE.jobCounts, running: 1, queued: 2 } });
    expect((await stateLine("Осталось: 3")).textContent).toBe("Осталось: 3");
  });

  it("blocked work without a model asks to connect one", async () => {
    renderSummary({ providerConfigured: false, blockedCount: 2 });
    expect((await stateLine("Модель не подключена")).textContent).toBe("Модель не подключена");
  });

  it("blocked work with a model means the token limit is used up", async () => {
    renderSummary({ providerConfigured: true, blockedCount: 2 });
    expect((await stateLine("Лимит токенов исчерпан")).textContent).toBe("Лимит токенов исчерпан");
  });

  it("idle queue is done", async () => {
    renderSummary({});
    expect((await stateLine("Всё обработано")).textContent).toBe("Всё обработано");
  });
});

type Counts = CoreStatus["jobCounts"];
const ZERO: Counts = { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 };
const sum = (a: Counts, b: Counts): Counts => ({
  queued: a.queued + b.queued,
  running: a.running + b.running,
  succeeded: a.succeeded + b.succeeded,
  retry_wait: a.retry_wait + b.retry_wait,
  failed: a.failed + b.failed,
  cancelled: a.cancelled + b.cancelled,
});

// A status with the given imports and cards; the state line is not under test here.
function busy(imports: Partial<Counts>, cards: Partial<Counts> = {}, extra: Partial<CoreStatus> = {}): Partial<CoreStatus> {
  const i = { ...ZERO, ...imports };
  const c = { ...ZERO, ...cards };
  return { jobCounts: sum(i, c), jobCountsByType: { import: i, card: c }, ...extra };
}

// The bars in order: collect, index, AI.
async function bars(): Promise<{ level: number; moving: boolean; width: string }[]> {
  const link = await screen.findByRole("link", { name: /^Обработка/ });
  return [...link.querySelectorAll<HTMLElement>("[data-level]")].map((el) => ({
    level: Number(el.dataset.level),
    moving: el.querySelector(".stage-sheen") !== null,
    width: el.style.width,
  }));
}

describe("stage bars in the menu", () => {
  it("three bars, one per stage: collect and index read the imports, AI the cards", async () => {
    renderSummary(busy({ succeeded: 2, queued: 2 }, { succeeded: 1, queued: 3 }));
    await waitFor(async () => expect(await bars()).toHaveLength(3));
    const [collect, index, ai] = await bars();
    // drawnLevel: 0.5 becomes 0.18 + 0.82 * 0.5, 0.25 becomes 0.18 + 0.82 * 0.25.
    expect(collect!.level).toBeCloseTo(0.59, 5);
    expect(index!.level).toBeCloseTo(0.59, 5);
    expect(ai!.level).toBeCloseTo(0.385, 5);
    expect(collect!.width).toBe("59%");
  });

  it("a started stage never looks empty: 1 of 25 527 draws the minimum", async () => {
    renderSummary(busy({ succeeded: 1, queued: 25526 }));
    await waitFor(async () => expect((await bars())[0]!.level).toBeGreaterThan(0));
    const collect = (await bars())[0]!;
    expect(collect.level).toBeGreaterThanOrEqual(0.18);
    expect(collect.level).toBeLessThan(0.19);
  });

  it("cancelled jobs are not counted in a stage's total", async () => {
    renderSummary(busy({ succeeded: 1, cancelled: 3 }));
    await waitFor(async () => expect((await bars())[0]!.level).toBe(1));
  });

  it("an empty queue shows every bar full", async () => {
    renderSummary(busy({}));
    await waitFor(async () => expect((await bars()).map((b) => b.level)).toEqual([1, 1, 1]));
  });

  it("a stage without jobs in a busy queue stays empty", async () => {
    renderSummary(busy({ succeeded: 2, queued: 2 }));
    await waitFor(async () => expect((await bars())[2]!.level).toBe(0));
  });

  it("a working stage drifts its light: imports run, and queued unblocked cards count as AI work", async () => {
    renderSummary(busy({ succeeded: 1, running: 1 }, { succeeded: 1, queued: 3 }));
    await waitFor(async () => expect((await bars()).map((b) => b.moving)).toEqual([true, true, true]));
  });

  it("only the imports run: the AI bar stands still when no card can run", async () => {
    renderSummary(busy({ succeeded: 1, running: 1 }, { succeeded: 1 }));
    await waitFor(async () => expect((await bars()).map((b) => b.moving)).toEqual([true, true, false]));
  });

  it("paused: nothing moves", async () => {
    renderSummary(busy({ succeeded: 1, running: 2 }, {}, { paused: true }));
    await waitFor(async () => expect((await bars()).some((b) => b.moving)).toBe(false));
  });

  it("one blocked card among running ones keeps the AI bar moving", async () => {
    renderSummary(busy({ succeeded: 1 }, { running: 15, queued: 10 }, { blockedCount: 1 }));
    await waitFor(async () => expect((await bars())[2]!.moving).toBe(true));
  });

  it("every queued card blocked and none running: the AI bar stands still", async () => {
    renderSummary(busy({ succeeded: 1 }, { queued: 2 }, { blockedCount: 2 }));
    await waitFor(async () => expect((await bars())[2]!.moving).toBe(false));
  });

  it("retry_wait left alone does not move any bar", async () => {
    renderSummary(busy({ retry_wait: 1 }, { retry_wait: 2 }));
    await waitFor(async () => expect((await bars()).some((b) => b.moving)).toBe(false));
  });
});
