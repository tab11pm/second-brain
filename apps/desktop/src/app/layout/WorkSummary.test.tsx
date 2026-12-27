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

  it("progress is succeeded over everything except cancelled", async () => {
    renderSummary({ jobCounts: { ...IDLE.jobCounts, succeeded: 3, queued: 1, cancelled: 5 } });
    await stateLine("Осталось: 1");
    const bar = document.querySelector<HTMLElement>('[aria-hidden="true"] > span');
    expect(bar?.style.width).toBe("75%");
  });

  it("an empty queue shows a full bar", async () => {
    renderSummary({});
    await stateLine("Всё обработано");
    const bar = document.querySelector<HTMLElement>('[aria-hidden="true"] > span');
    expect(bar?.style.width).toBe("100%");
  });
});
