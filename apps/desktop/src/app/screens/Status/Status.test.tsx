import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreStatus, JobDto } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Status } from "./Status";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const STATUS: CoreStatus = {
  paused: false,
  providerConfigured: false,
  jobCounts: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 0, sessions: 0, messages: 0, cards: 0 },
};

const job = (id: string, o: Partial<JobDto>): JobDto => ({
  id,
  type: "card",
  state: "queued",
  attempts: 0,
  nextAttemptAt: null,
  blockedReason: null,
  error: null,
  projectId: "p1",
  createdAt: "2026-11-11T10:00:00.000Z",
  updatedAt: "2026-11-11T10:00:00.000Z",
  ...o,
});

// The count shown next to a state label inside one stage.
const stat = (region: HTMLElement, label: string) => within(region).getByText(label).nextElementSibling?.textContent;

describe("status screen", () => {
  it("shows counts per state", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        getStatus: async () => ({ ...STATUS, counts: { projects: 1, sessions: 2, messages: 12, cards: 3 } }),
        listJobs: async () => [
          job("i1", { type: "import", state: "succeeded" }),
          job("i2", { type: "import", state: "running" }),
          job("c1", { state: "queued" }),
          job("c2", { state: "queued" }),
          job("c3", { state: "failed" }),
          job("c4", { state: "retry_wait" }),
          job("c5", { state: "cancelled" }),
        ],
      }),
    });
    const collect = await screen.findByRole("region", { name: "Сбор" });
    expect(stat(collect, "Готово")).toBe("1");
    expect(stat(collect, "Выполняются")).toBe("1");
    expect(stat(collect, "Ожидают")).toBe("0");
    const ai = screen.getByRole("region", { name: "AI-обработка" });
    expect(stat(ai, "Ожидают")).toBe("2");
    expect(stat(ai, "Ошибка")).toBe("1");
    expect(stat(ai, "Повтор позже")).toBe("1");
    expect(stat(ai, "Отменено")).toBe("1");
    const index = screen.getByRole("region", { name: "Индексация" });
    expect(within(index).getByText("Проиндексировано: 12 сообщений, 3 карточек")).toBeTruthy();
  });

  it("blocked jobs explain missing model", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        listJobs: async () => [
          job("c1", { blockedReason: "provider_not_configured" }),
          job("c2", { blockedReason: "provider_not_configured" }),
        ],
      }),
    });
    expect(await screen.findByText("Модель не настроена")).toBeTruthy();
    expect(screen.getByText("Заблокировано заданий AI-обработки: 2")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Настроить модель" }).getAttribute("href")).toBe("/model");
  });

  it("retry failed calls retryFailed", async () => {
    const retryFailed = vi.fn(async () => {});
    renderWithApp(<Status />, { core: createFakeCore({ retryFailed }) });
    fireEvent.click(await screen.findByRole("button", { name: "Повторить ошибочные" }));
    await waitFor(() => expect(retryFailed).toHaveBeenCalledTimes(1));
  });

  it("pause toggles label and state", async () => {
    let paused = false;
    const pauseQueue = vi.fn(async () => {
      paused = true;
    });
    const resumeQueue = vi.fn(async () => {
      paused = false;
    });
    renderWithApp(<Status />, {
      core: createFakeCore({ getStatus: async () => ({ ...STATUS, paused }), pauseQueue, resumeQueue }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Пауза" }));
    expect(await screen.findByRole("button", { name: "Возобновить" })).toBeTruthy();
    expect(screen.getByText("Очередь на паузе")).toBeTruthy();
    expect(pauseQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Возобновить" }));
    expect(await screen.findByRole("button", { name: "Пауза" })).toBeTruthy();
    expect(screen.getByText("Очередь работает")).toBeTruthy();
    expect(resumeQueue).toHaveBeenCalledTimes(1);
  });
});
