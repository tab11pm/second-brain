import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route, Routes } from "react-router";
import type { CoreStatus, JobDto } from "@second-brain/plugin-sdk";
import { detailsCard, detailValue } from "../../testing/details-card";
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
    const collect = await detailsCard("Сбор");
    expect(detailValue(collect, "Готово")).toBe("1");
    expect(detailValue(collect, "Выполняются")).toBe("1");
    expect(detailValue(collect, "Ожидают")).toBe("0");
    const ai = await detailsCard("AI-обработка");
    expect(detailValue(ai, "Ожидают")).toBe("2");
    expect(detailValue(ai, "Ошибка")).toBe("1");
    expect(detailValue(ai, "Повтор позже")).toBe("1");
    expect(detailValue(ai, "Отменено")).toBe("1");
    const index = await detailsCard("Индексация");
    expect(detailValue(index, "Сообщения")).toBe("12");
    expect(detailValue(index, "Карточки")).toBe("3");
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
    const ai = await detailsCard("AI-обработка");
    expect(within(ai).getByText("Модель не настроена")).toBeTruthy();
    expect(detailValue(ai, "Заблокировано")).toBe("2");
    expect(within(ai).getByRole("link", { name: "Настроить модель" }).getAttribute("href")).toBe("/model");
  });

  it("clicking the model link navigates to the model screen", async () => {
    renderWithApp(
      <Routes>
        <Route path="/status" element={<Status />} />
        <Route path="/model" element={<p>Экран модели</p>} />
      </Routes>,
      {
        core: createFakeCore({ listJobs: async () => [job("c1", { blockedReason: "provider_not_configured" })] }),
      },
    );
    const ai = await detailsCard("AI-обработка");
    fireEvent.click(within(ai).getByRole("link", { name: "Настроить модель" }));
    expect(await screen.findByText("Экран модели")).toBeTruthy();
  });

  it("the details toggle flips its label", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({ listJobs: async () => [job("c1", { state: "cancelled" })] }),
    });
    const collect = await detailsCard("Сбор");
    fireEvent.click(within(collect).getByRole("button", { name: "Подробнее" }));
    expect(within(collect).getByRole("button", { name: "Свернуть" })).toBeTruthy();
  });

  it("last errors: three newest as rows, older ones behind the toggle", async () => {
    const error = (code: string, message: string, at: string) => ({ jobId: code, code, message, at });
    renderWithApp(<Status />, {
      core: createFakeCore({
        getStatus: async () => ({
          ...STATUS,
          lastErrors: [
            error("auth_failed", "denied", "2026-11-11T10:04:00.000Z"),
            error("c_two", "Сбой два", "2026-11-11T10:03:00.000Z"),
            error("c_three", "Сбой три", "2026-11-11T10:02:00.000Z"),
            error("c_four", "Сбой четыре", "2026-11-11T10:01:00.000Z"),
          ],
        }),
      }),
    });
    const errors = await detailsCard("Последние ошибки");
    await waitFor(() => expect(detailValue(errors, "Провайдер отклонил ключ.")).toContain(" · auth_failed"));
    expect(detailValue(errors, "Сбой два")).toContain(" · c_two");
    expect(detailValue(errors, "Сбой три")).toContain(" · c_three");
    expect(detailValue(errors, "Сбой четыре")).toContain(" · c_four");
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
