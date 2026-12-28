import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route, Routes } from "react-router";
import type { CoreStatus, JobDto, ProjectDto } from "@second-brain/plugin-sdk";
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
  jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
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

const failed = (id: string, code: string, updatedAt: string, attempts = 1): JobDto =>
  job(id, { state: "failed", error: { code, message: code, retryable: true }, updatedAt, attempts });

const PROJECT: ProjectDto = {
  id: "p1",
  displayName: "atlas-api",
  canonicalPath: null,
  sources: [],
  selected: true,
  importFrom: null,
  exclusions: [],
  recommendation: null,
  isNew: false,
  sessions: [],
};

// The stage table row of one stage, read as its cells: waiting, running, done, failed.
function stageCells(stage: string): string[] {
  const table = screen.getByRole("table");
  const row = within(table).getByRole("rowheader", { name: stage }).closest("tr")!;
  return within(row)
    .getAllByRole("cell")
    .map((c) => c.textContent ?? "");
}

describe("status screen", () => {
  it("stage table: counts per queue with the retry and cancel footnote", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        getStatus: async () => ({ ...STATUS, counts: { projects: 1, sessions: 2, messages: 12, cards: 3 } }),
        listJobs: async () => [
          job("i1", { type: "import", state: "succeeded" }),
          job("i2", { type: "import", state: "running" }),
          job("c1", { state: "queued" }),
          job("c2", { state: "queued" }),
          job("c3", { state: "failed", error: { code: "timeout", message: "t", retryable: true } }),
          job("c4", { state: "retry_wait" }),
          job("c5", { state: "cancelled" }),
        ],
      }),
    });
    expect(await screen.findByRole("columnheader", { name: "Ждут" })).toBeTruthy();
    expect(stageCells("Сбор")).toEqual(["0", "1", "1", "0"]);
    expect(stageCells("AI-обработка")).toEqual(["2", "0", "0", "1"]);
    expect(screen.getByText("Повторятся позже: 1 · Отменено: 1")).toBeTruthy();
  });

  it("zero counts are shown and no footnote appears without retries or cancels", async () => {
    renderWithApp(<Status />, { core: createFakeCore({ listJobs: async () => [job("c1", { state: "succeeded" })] }) });
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(stageCells("Сбор")).toEqual(["0", "0", "0", "0"]);
    expect(stageCells("AI-обработка")).toEqual(["0", "0", "1", "0"]);
    expect(screen.queryByText(/Повторятся позже|Отменено/)).toBeNull();
  });

  it("blocked cards name the missing model and count the waiting cards", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        listJobs: async () =>
          Array.from({ length: 24394 }, (_, i) => job(`c${i}`, { blockedReason: "provider_not_configured" })),
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getByText(/^Модель не настроена\. Ждут карточки: 24\s394\.$/)).toBeTruthy();
    expect(within(box).getByRole("link", { name: "Настроить модель" }).getAttribute("href")).toBe("/settings/model");
  });

  it("clicking the model link navigates to the model screen", async () => {
    renderWithApp(
      <Routes>
        <Route path="/status" element={<Status />} />
        <Route path="/settings/model" element={<p>Экран модели</p>} />
      </Routes>,
      {
        core: createFakeCore({ listJobs: async () => [job("c1", { blockedReason: "provider_not_configured" })] }),
      },
    );
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    fireEvent.click(within(box).getByRole("link", { name: "Настроить модель" }));
    expect(await screen.findByText("Экран модели")).toBeTruthy();
  });

  it("failed jobs are grouped by code, newest first, three codes at most then a count", async () => {
    const now = Date.now();
    const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
    renderWithApp(<Status />, {
      core: createFakeCore({
        listJobs: async () => [
          ...Array.from({ length: 9 }, (_, i) => failed(`n${i}`, "network_unavailable", at(0))),
          ...Array.from({ length: 2 }, (_, i) => failed(`a${i}`, "auth_failed", at(1), 3)),
          failed("t1", "timeout", at(2)),
          failed("x1", "invalid_output", at(3)),
        ],
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    const lines = within(box).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Нет сети: 9 заданий, последний раз сегодня в");
    expect(lines[0]).toContain("network_unavailable");
    expect(lines[1]).toContain("Провайдер отклонил ключ: 2 задания, последний раз");
    expect(lines[2]).toContain("Превышено время ожидания: 1 задание");
    expect(lines[3]).toBe("и ещё 1");
  });

  it("a CLI provider that is not logged in or has a missing program is a model problem", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        listJobs: async () => [failed("c1", "cli_not_logged_in", "2026-11-11T10:04:00.000Z"), failed("c2", "cli_not_found", "2026-11-11T10:03:00.000Z")],
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getByRole("link", { name: "Проверить модель" }).getAttribute("href")).toBe("/settings/model");
  });
  it("retry failed calls retryFailed from the attention box", async () => {
    const retryFailed = vi.fn(async () => {});
    renderWithApp(<Status />, {
      core: createFakeCore({ retryFailed, listJobs: async () => [failed("c1", "timeout", new Date().toISOString())] }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    fireEvent.click(within(box).getByRole("button", { name: "Повторить ошибочные" }));
    await waitFor(() => expect(retryFailed).toHaveBeenCalledTimes(1));
  });

  it("auth failure: attention box with working retry and a link to the model settings", async () => {
    const retryFailed = vi.fn(async () => {});
    renderWithApp(<Status />, {
      core: createFakeCore({
        retryFailed,
        listJobs: async () => [
          failed("c1", "auth_failed", "2026-11-11T10:04:00.000Z", 3),
          failed("c2", "auth_failed", "2026-11-11T10:03:00.000Z"),
        ],
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getByText("Есть задания с ошибкой")).toBeTruthy();
    expect(within(box).getByText("auth_failed", { exact: true })).toBeTruthy();
    expect(within(box).getByRole("link", { name: "Проверить модель" }).getAttribute("href")).toBe("/settings/model");
    // The header has no second retry button: the box one is the only one.
    expect(screen.getAllByRole("button", { name: "Повторить ошибочные" })).toHaveLength(1);
    fireEvent.click(within(box).getByRole("button", { name: "Повторить ошибочные" }));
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
    expect(await screen.findByRole("button", { name: "Продолжить" })).toBeTruthy();
    expect(screen.getByText("Очередь на паузе")).toBeTruthy();
    expect(pauseQueue).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Продолжить" }));
    expect(await screen.findByRole("button", { name: "Пауза" })).toBeTruthy();
    expect(screen.getByText("Пока нечего обрабатывать")).toBeTruthy();
    expect(resumeQueue).toHaveBeenCalledTimes(1);
  });

  it("spins the lead and shows the remaining count only while jobs can progress", async () => {
    const busy = { ...STATUS, jobCounts: { ...STATUS.jobCounts, running: 1, queued: 3 }, blockedCount: 1 };
    const { unmount } = renderWithApp(<Status />, {
      core: createFakeCore({ getStatus: async () => busy, listJobs: async () => [] }),
    });
    const lead = await screen.findByText("Идёт обработка, осталось: 3");
    expect(lead.querySelector("svg")?.getAttribute("class")).toContain("animate-spin");
    unmount();
    cleanup();

    renderWithApp(<Status />, { core: createFakeCore({ getStatus: async () => STATUS, listJobs: async () => [] }) });
    const idle = await screen.findByText("Пока нечего обрабатывать");
    expect(screen.queryByText(/Идёт обработка/)).toBeNull();
    expect(idle.querySelector("svg")).toBeNull();
  });

  it.each([
    ["paused", { paused: true }, [], "Очередь на паузе"],
    ["failed jobs", {}, [failed("c1", "timeout", new Date().toISOString()), failed("c2", "timeout", new Date().toISOString())], "Есть ошибки: 2"],
    ["working", { jobCounts: { ...STATUS.jobCounts, queued: 2 } }, [], "Идёт обработка, осталось: 2"],
    [
      "blocked without a provider",
      { blockedCount: 1, jobCounts: { ...STATUS.jobCounts, queued: 1 } },
      [job("c1", { blockedReason: "provider_not_configured" })],
      "Карточки ждут модель",
    ],
    [
      "blocked by budget",
      { blockedCount: 1, jobCounts: { ...STATUS.jobCounts, queued: 1 } },
      [job("c1", { blockedReason: "budget_exhausted" })],
      "Лимит токенов исчерпан",
    ],
    [
      "blocked by the subscription limit",
      { blockedCount: 1, jobCounts: { ...STATUS.jobCounts, queued: 1 } },
      [job("c1", { blockedReason: "quota_exhausted" })],
      "Карточки ждут лимит подписки",
    ],
    ["no jobs", {}, [], "Пока нечего обрабатывать"],
    ["everything done", {}, [job("c1", { state: "succeeded" })], "Всё обработано"],
  ])("lead text when %s", async (_name, status, jobs, lead) => {
    renderWithApp(<Status />, {
      core: createFakeCore({ getStatus: async () => ({ ...STATUS, ...status }), listJobs: async () => jobs }),
    });
    expect(await screen.findByText(lead)).toBeTruthy();
  });

  it("recent jobs: newest first, up to eight, project name or a dash when unknown", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        listProjects: async () => [PROJECT],
        listJobs: async () => [
          job("old", { type: "import", state: "succeeded", projectId: "p1", updatedAt: "2026-11-11T09:00:00.000Z" }),
          job("mid", { state: "queued", projectId: "p1", updatedAt: "2026-11-11T11:00:00.000Z" }),
          job("new", { state: "running", projectId: "gone", updatedAt: "2026-11-11T12:00:00.000Z" }),
        ],
      }),
    });
    const section = (await screen.findByRole("heading", { name: "Последние задания" })).closest("section")!;
    const rows = within(section).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Составить карточку");
    expect(rows[0]).toContain("—");
    expect(rows[1]).toContain("atlas-api");
    expect(rows[1]).toContain("Ожидают");
    expect(rows[2]).toContain("Прочитать сессию");
    expect(rows[2]).toContain("Готово");
  });

  it("cancel buttons are disabled when their count is zero", async () => {
    renderWithApp(<Status />, { core: createFakeCore({ listJobs: async () => [] }) });
    const cancel = (await screen.findByRole("button", { name: "Отменить ожидающие" })) as HTMLButtonElement;
    expect(cancel.disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Остановить выполняющиеся" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("index stage follows the import fraction and names the messages once there are some", async () => {
    const { unmount } = renderWithApp(<Status />, {
      core: createFakeCore({
        getStatus: async () => ({ ...STATUS, counts: { projects: 1, sessions: 2, messages: 12, cards: 0 } }),
        listJobs: async () => [
          job("i1", { type: "import", state: "succeeded" }),
          job("i2", { type: "import", state: "queued" }),
        ],
      }),
    });
    const index = await screen.findByRole("progressbar", { name: "Индексация" });
    expect(index.getAttribute("aria-valuenow")).toBe("50");
    expect(index.getAttribute("aria-valuetext")).toBe("12, сообщений в поиске");
    expect(screen.getByRole("progressbar", { name: "Сбор" }).getAttribute("aria-valuenow")).toBe("50");
    unmount();
    cleanup();

    renderWithApp(<Status />, {
      core: createFakeCore({ listJobs: async () => [job("i1", { type: "import", state: "queued" })] }),
    });
    const waiting = await screen.findByRole("progressbar", { name: "Индексация" });
    expect(waiting.getAttribute("aria-valuenow")).toBe("0");
    expect(waiting.getAttribute("aria-valuetext")).toBe("0, ждёт сбора");
  });

  it("stage counts use the locale separator, and the AI pill shows the finished count with the total in the caption", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        getStatus: async () => ({ ...STATUS, counts: { projects: 1, sessions: 2, messages: 24883, cards: 1 } }),
        listJobs: async () => [
          job("i1", { type: "import", state: "succeeded" }),
          job("c1", { state: "succeeded" }),
          job("c2", { state: "queued" }),
          job("c3", { state: "queued" }),
          job("c4", { state: "running" }),
        ],
      }),
    });
    const index = await screen.findByRole("progressbar", { name: "Индексация" });
    expect(index.getAttribute("aria-valuetext")).toBe("24\u00a0883, сообщений в поиске");
    const ai = screen.getByRole("progressbar", { name: "AI-обработка" });
    expect(ai.getAttribute("aria-valuenow")).toBe("25");
    expect(ai.getAttribute("aria-valuetext")).toBe("1, карточек готово из 4");
    expect(within(ai.parentElement!).getByText("1")).toBeTruthy();
  });

  describe("stage activity and waves", () => {
    type Counts = CoreStatus["jobCountsByType"]["import"];
    const sized = (c: Partial<Counts>): Counts => ({ ...STATUS.jobCountsByType.import, ...c });
    // Renders the screen with one status poll and returns the wave switch the sounds layer receives.
    function renderStatus(status: CoreStatus) {
      const setWaves = vi.fn();
      renderWithApp(<Status />, {
        core: createFakeCore({ getStatus: async () => status, listJobs: async () => [] }),
        sounds: { play: vi.fn(), setWaves, refreshWaves: vi.fn() },
      });
      return setWaves;
    }
    // The stepper stages whose pill shows as active, by their labels.
    async function activeStages(): Promise<string[]> {
      await screen.findByRole("progressbar", { name: "Сбор" });
      return screen
        .getAllByRole("progressbar")
        .filter((pill) => pill.hasAttribute("data-active"))
        .map((pill) => pill.getAttribute("aria-label") ?? "");
    }

    it("collecting: collect and index are active and the waves run", async () => {
      const setWaves = renderStatus({ ...STATUS, jobCounts: { ...STATUS.jobCounts, running: 1 }, jobCountsByType: { ...STATUS.jobCountsByType, import: sized({ running: 1 }) } });
      expect(await activeStages()).toEqual(["Сбор", "Индексация"]);
      expect(setWaves).toHaveBeenCalledWith(true);
    });

    it("indexing with messages in the search: index is active and the waves run", async () => {
      const setWaves = renderStatus({ ...STATUS, counts: { ...STATUS.counts, messages: 386 }, jobCountsByType: { ...STATUS.jobCountsByType, import: sized({ queued: 2, succeeded: 386 }) } });
      expect(await activeStages()).toEqual(["Сбор", "Индексация"]);
      expect(setWaves).toHaveBeenCalledWith(true);
    });

    it("cards: only AI is active while a card runs past a blocked one, and the waves run", async () => {
      const setWaves = renderStatus({ ...STATUS, blockedCount: 1, jobCounts: { ...STATUS.jobCounts, running: 15, queued: 10 }, jobCountsByType: { ...STATUS.jobCountsByType, card: { ...STATUS.jobCountsByType.card, running: 15, queued: 10 } } });
      expect(await activeStages()).toEqual(["AI-обработка"]);
      expect(setWaves).toHaveBeenCalledWith(true);
    });

    it("all cards blocked and nothing running: no stage is active and the waves stay off", async () => {
      const setWaves = renderStatus({ ...STATUS, blockedCount: 4, jobCounts: { ...STATUS.jobCounts, queued: 4 }, jobCountsByType: { ...STATUS.jobCountsByType, card: { ...STATUS.jobCountsByType.card, queued: 4 } } });
      expect(await activeStages()).toEqual([]);
      expect(setWaves).not.toHaveBeenCalledWith(true);
    });

    it("paused: no stage is active even with running jobs", async () => {
      const setWaves = renderStatus({ ...STATUS, paused: true, jobCounts: { ...STATUS.jobCounts, running: 2 }, jobCountsByType: { ...STATUS.jobCountsByType, import: sized({ running: 2 }) } });
      expect(await activeStages()).toEqual([]);
      expect(setWaves).not.toHaveBeenCalledWith(true);
    });

    it("first load alone is not work: finished jobs already there keep every stage still", async () => {
      const setWaves = renderStatus({ ...STATUS, counts: { ...STATUS.counts, messages: 500 }, jobCountsByType: { ...STATUS.jobCountsByType, import: sized({ succeeded: 10 }), card: { ...STATUS.jobCountsByType.card, succeeded: 99 } } });
      expect(await activeStages()).toEqual([]);
      expect(setWaves).not.toHaveBeenCalledWith(true);
    });
  });
});

describe("status: quota block", () => {
  it("a quota-blocked queue shows its text and the retry button calls retryFailed once", async () => {
    const retryFailed = vi.fn(async () => {});
    renderWithApp(<Status />, {
      core: createFakeCore({
        retryFailed,
        getStatus: async () => ({ ...STATUS, blockedCount: 1, jobCounts: { ...STATUS.jobCounts, queued: 1 } }),
        listJobs: async () => [job("c1", { blockedReason: "quota_exhausted" })],
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getByText("Лимит подписки исчерпан. Следующая попытка в течение 30 минут.", { exact: false })).toBeTruthy();
    fireEvent.click(within(box).getByRole("button", { name: "Повторить сейчас" }));
    await waitFor(() => expect(retryFailed).toHaveBeenCalledTimes(1));
  });
});

describe("card failure reasons", () => {
  const invalid = (id: string, details: Record<string, unknown> | undefined) =>
    job(id, {
      state: "failed",
      error: { code: "invalid_output", message: "invalid_output", retryable: true, ...(details ? { details } : {}) },
      updatedAt: "2026-11-11T10:04:00.000Z",
      attempts: 5,
    });

  it("the attention line and the job row say why the answer failed, by path only", async () => {
    renderWithApp(<Status />, {
      core: createFakeCore({
        listJobs: async () => [invalid("s1", { reason: "schema", paths: ["cards.0.atoms.2.refs"] })],
      }),
    });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    const [line] = within(box).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(line).toContain("Ответ модели не прошёл проверку (не хватает или неверны поля: cards.0.atoms.2.refs): 1 задание");
    const section = (await screen.findByRole("heading", { name: "Последние задания" })).closest("section")!;
    const [row] = within(section).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(row).toContain("Ошибка · Ответ модели не прошёл проверку (не хватает или неверны поля: cards.0.atoms.2.refs) · попытка 5");
  });

  it.each([
    [{ reason: "not_json" }, "(модель ответила не в формате JSON)"],
    [{ reason: "truncated" }, "(ответ оборвался, уменьшите размер запроса)"],
    [{ reason: "schema", paths: [] }, "(ответ не соответствует схеме)"],
    [{ reason: "stream" }, "(программа прислала непонятную служебную строку)"],
    [{ reason: "no_answer" }, "(программа завершилась без ответа)"],
    [{ reason: "too_large" }, "(ответ слишком большой)"],
  ])("reason %j reads as %s", async (details, text) => {
    renderWithApp(<Status />, { core: createFakeCore({ listJobs: async () => [invalid("s1", details)] }) });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getAllByRole("listitem")[0]!.textContent).toContain(`Ответ модели не прошёл проверку ${text}`);
  });

  it("a failure without details keeps the plain text", async () => {
    renderWithApp(<Status />, { core: createFakeCore({ listJobs: async () => [invalid("s1", undefined)] }) });
    const box = await screen.findByRole("region", { name: "Требует внимания" });
    expect(within(box).getAllByRole("listitem")[0]!.textContent).toContain("Ответ модели не прошёл проверку: 1 задание");
  });
});
