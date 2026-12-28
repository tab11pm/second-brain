import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CoreClient,
  CoreEvent,
  CoreStatus,
  JobDto,
  ProjectDto,
  RecentCardDto,
  RecentPage,
  RecentQuery,
  ReplacementDto,
  UiPageProps,
} from "@second-brain/plugin-sdk";
import { DashboardPage } from "./DashboardPage";

afterEach(cleanup);

const status: CoreStatus = {
  paused: false,
  providerConfigured: true,
  jobCounts: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 },
  jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 2, sessions: 11, messages: 56, cards: 5 },
};

const project = (o: Partial<ProjectDto> & { id: string; displayName: string }): ProjectDto => ({
  canonicalPath: null,
  sources: [],
  selected: true,
  importFrom: null,
  exclusions: [],
  recommendation: null,
  isNew: false,
  sessions: [],
  ...o,
});

const card = (id: string, o: Partial<RecentCardDto> = {}): RecentCardDto => ({
  id,
  title: `Карточка ${id}`,
  projectId: "p1",
  sourceId: "s1",
  eventAt: "2026-11-10T10:00:00.000Z",
  superseded: false,
  atoms: [
    { id: `${id}-d`, type: "decision", text: `Решение ${id}` },
    { id: `${id}-p`, type: "problem", text: `Проблема ${id}` },
    { id: `${id}-f`, type: "fact", text: `Факт ${id}` },
  ],
  ...o,
});

const page = (items: RecentCardDto[], o: Partial<RecentPage> = {}): RecentPage => ({
  items,
  total: items.length,
  counts: { fact: 0, decision: 0, problem: 0, solution: 0, constraint: 0 },
  cursor: null,
  hasMore: false,
  ...o,
});

const replacement = (id: string): ReplacementDto => ({
  atomId: `a-${id}`,
  cardId: `c-${id}`,
  projectId: "p1",
  before: { text: `Старое ${id}`, eventAt: "2026-08-18T10:00:00.000Z" },
  after: { text: `Новое ${id}`, eventAt: "2026-10-07T10:00:00.000Z" },
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((a) => {
    resolve = a;
  });
  return { promise, resolve };
}

// A fake core with the calls the page makes. listRecentCards answers at once unless a test says otherwise.
function makeCore(o: {
  recent?: (q: RecentQuery) => Promise<RecentPage>;
  replacements?: ReplacementDto[];
  status?: Partial<CoreStatus>;
  jobs?: JobDto[];
  projects?: ProjectDto[];
  confirm?: () => Promise<void>;
  unsubscribe?: () => void;
}) {
  const listeners = new Set<(e: CoreEvent) => void>();
  const recent = vi.fn((q: RecentQuery) => o.recent?.(q) ?? Promise.resolve(page([card("c1")])));
  const core = {
    getStatus: async () => ({ ...status, ...o.status }),
    listProjects: async () => o.projects ?? [project({ id: "p1", displayName: "atlas-api" })],
    listSources: async () => [],
    listJobs: async () => o.jobs ?? [],
    listRecentCards: recent,
    listReplacements: async () => o.replacements ?? [],
    confirmSupersedes: vi.fn(o.confirm ?? (async () => {})),
    subscribe: vi.fn((l: (e: CoreEvent) => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
        o.unsubscribe?.();
      };
    }),
  } as unknown as CoreClient;
  const emit = () => listeners.forEach((l) => l({ type: "job.changed", jobId: "j" }));
  return { core, recent, emit, listeners };
}

function renderPage(core: CoreClient, open = vi.fn()) {
  const props: UiPageProps = { core, pluginId: "dashboard", open, heading: <h1>Обзор</h1> };
  const utils = render(<DashboardPage {...props} />);
  return { ...utils, open };
}

const feedButton = (title: string) => screen.findByRole("button", { name: title });

describe("overview feed", () => {
  it("lists cards as one button each, named by the title, with at most two atoms", async () => {
    const { core } = makeCore({ recent: async () => page([card("c1"), card("c2")], { total: 2 }) });
    renderPage(core);
    expect(await feedButton("Карточка c1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Карточка c2" })).toBeTruthy();
    expect(screen.getByText("Решение c1")).toBeTruthy();
    expect(screen.getByText("Проблема c1")).toBeTruthy();
    // The third atom is cut off: a card shows two lines.
    expect(screen.queryByText("Факт c1")).toBeNull();
    expect(screen.getAllByText("10 ноября").length).toBeGreaterThan(0);
  });

  it("opens the record when a card is chosen", async () => {
    const { core } = makeCore({});
    const { open } = renderPage(core);
    fireEvent.click(await feedButton("Карточка c1"));
    expect(open).toHaveBeenCalledWith({ record: "c1" });
  });

  it("writes the lead with plural forms from the period counts", async () => {
    const { core } = makeCore({
      recent: async () =>
        page([card("c1")], { total: 5, counts: { fact: 0, decision: 2, problem: 0, solution: 1, constraint: 0 } }),
    });
    renderPage(core);
    expect(await screen.findByText("Новое в базе: 2 решения, 1 исправление, 5 карточек.")).toBeTruthy();
  });

  it("the lead describes the base: the card count is left out while a filter is on", async () => {
    const { core } = makeCore({
      recent: async () =>
        page([card("c1")], { total: 5, counts: { fact: 0, decision: 2, problem: 0, solution: 1, constraint: 0 } }),
    });
    renderPage(core);
    await screen.findByText("Новое в базе: 2 решения, 1 исправление, 5 карточек.");
    fireEvent.click(screen.getByRole("button", { name: "Решения" }));
    await waitFor(() => expect(screen.getByText("Новое в базе: 2 решения, 1 исправление.")).toBeTruthy());
  });

  it("«Решения» asks for decision and constraint, «Проблемы» for problem and solution", async () => {
    const { core, recent } = makeCore({});
    renderPage(core);
    await feedButton("Карточка c1");
    fireEvent.click(screen.getByRole("button", { name: "Решения" }));
    await waitFor(() =>
      expect(recent).toHaveBeenLastCalledWith(expect.objectContaining({ types: ["decision", "constraint"] })),
    );
    expect(screen.getByRole("button", { name: "Решения" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Проблемы" }));
    await waitFor(() =>
      expect(recent).toHaveBeenLastCalledWith(expect.objectContaining({ types: ["problem", "solution"] })),
    );
  });

  it("ignores the answer of a filter that a quicker change replaced", async () => {
    const problems = deferred<RecentPage>();
    const decisions = deferred<RecentPage>();
    const { core } = makeCore({
      recent: async (q) => {
        if (q.types?.[0] === "problem") return problems.promise;
        if (q.types?.[0] === "decision") return decisions.promise;
        return page([card("c0")]);
      },
    });
    renderPage(core);
    await feedButton("Карточка c0");
    fireEvent.click(screen.getByRole("button", { name: "Проблемы" }));
    fireEvent.click(screen.getByRole("button", { name: "Решения" }));
    decisions.resolve(page([card("dec")]));
    expect(await feedButton("Карточка dec")).toBeTruthy();
    problems.resolve(page([card("prob")]));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Карточка prob" })).toBeNull();
    expect(screen.getByRole("button", { name: "Решения" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("«За всё время» sends no lower bound", async () => {
    const { core, recent } = makeCore({});
    renderPage(core);
    await feedButton("Карточка c1");
    expect(recent.mock.calls[0]![0].since).toEqual(expect.any(String));
    fireEvent.pointerDown(screen.getByRole("combobox", { name: "Период" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("option", { name: "За всё время" }));
    await waitFor(() => expect(recent).toHaveBeenLastCalledWith(expect.objectContaining({ since: undefined })));
  });

  it("«Показать ещё» appends the next page after its cursor", async () => {
    const { core, recent } = makeCore({
      recent: async (q) =>
        q.cursor === "next"
          ? page([card("c2")], { total: 2 })
          : page([card("c1")], { total: 2, cursor: "next", hasMore: true }),
    });
    renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "Показать ещё" }));
    expect(await feedButton("Карточка c2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Карточка c1" })).toBeTruthy();
    expect(recent).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "next" }));
  });

  it("a refresh re-reads the loaded pages and keeps the focus and the scroll position", async () => {
    const { core, recent, emit } = makeCore({
      recent: async (q) =>
        q.cursor === "next"
          ? page([card("c2")], { total: 2 })
          : page([card("c1")], { total: 2, cursor: "next", hasMore: true }),
    });
    const { container } = renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "Показать ещё" }));
    const second = await feedButton("Карточка c2");
    second.focus();
    const pane = container.querySelector("section.panel-read") as HTMLElement;
    pane.scrollTop = 80;

    const before = recent.mock.calls.length;
    emit();
    await waitFor(() => expect(recent.mock.calls.length).toBe(before + 2));
    expect(recent).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "next" }));
    expect(screen.getByRole("button", { name: "Карточка c1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Карточка c2" })).toBe(second);
    expect(document.activeElement).toBe(second);
    expect(pane.scrollTop).toBe(80);
  });

  it("a superseded card stays in the feed, marked", async () => {
    const { core } = makeCore({ recent: async () => page([card("old", { superseded: true }), card("new")]) });
    renderPage(core);
    const old = await feedButton("Карточка old");
    expect(within(old).getByText("Заменено")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Карточка new" })).queryByText("Заменено")).toBeNull();
  });

  it("orders the two lines decision, problem, solution, constraint, fact before the limit", async () => {
    const fact = { id: "f", type: "fact" as const, text: "Факт" };
    const problem = { id: "p", type: "problem" as const, text: "Проблема" };
    const decision = { id: "d", type: "decision" as const, text: "Решение" };
    const { core } = makeCore({ recent: async () => page([card("c1", { atoms: [fact, problem, decision] })]) });
    renderPage(core);
    const button = await feedButton("Карточка c1");
    expect(button.textContent).toContain("Решение: Решение");
    expect(button.textContent).toContain("Проблема: Проблема");
    expect(button.textContent).not.toContain("Факт");
    expect(button.textContent!.indexOf("Решение")).toBeLessThan(button.textContent!.indexOf("Проблема"));
  });

  it("refreshes never overlap: a burst during a running refresh gives one trailing refresh", async () => {
    let slow = false;
    let inFlight = 0;
    let maxInFlight = 0;
    const { core, recent, emit } = makeCore({
      recent: async () => {
        const wait = slow ? 1500 : 0;
        slow = false;
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, wait));
        inFlight--;
        return page([card("c1")]);
      },
    });
    renderPage(core);
    await feedButton("Карточка c1");
    const base = recent.mock.calls.length;
    slow = true;
    emit();
    emit();
    await new Promise((r) => setTimeout(r, 1900));
    expect(recent.mock.calls.length).toBe(base + 2);
    expect(maxInFlight).toBe(1);
  });

  it("a refresh that overlaps «Показать ещё» reads the new page too", async () => {
    let holdFirst: Promise<RecentPage> | undefined;
    const { core, recent, emit } = makeCore({
      recent: async (q) => {
        if (q.cursor === "next") return page([card("c2")], { total: 2 });
        if (holdFirst) {
          const held = holdFirst;
          holdFirst = undefined;
          return held;
        }
        return page([card("c1")], { total: 2, cursor: "next", hasMore: true });
      },
    });
    renderPage(core);
    await feedButton("Карточка c1");

    const held = deferred<RecentPage>();
    holdFirst = held.promise;
    emit();
    fireEvent.click(screen.getByRole("button", { name: "Показать ещё" }));
    expect(await feedButton("Карточка c2")).toBeTruthy();

    held.resolve(page([card("c1")], { total: 2, cursor: "next", hasMore: true }));
    await waitFor(() => expect(recent.mock.calls.slice(-2).map((c) => c[0].cursor)).toEqual([undefined, "next"]));
    expect(await feedButton("Карточка c2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Карточка c1" })).toBeTruthy();
  });

  it("collapses a burst of core events into one call now and one trailing call", async () => {
    const { core, recent, emit } = makeCore({});
    renderPage(core);
    await feedButton("Карточка c1");
    const base = recent.mock.calls.length;
    emit();
    emit();
    emit();
    expect(recent.mock.calls.length).toBe(base + 1);
    await new Promise((r) => setTimeout(r, 1100));
    expect(recent.mock.calls.length).toBe(base + 2);
  });

  it("stops listening on unmount", async () => {
    const unsubscribe = vi.fn();
    const { core, emit, listeners } = makeCore({ unsubscribe });
    const { unmount } = renderPage(core);
    await feedButton("Карточка c1");
    // Feed, replacements and summary each subscribe; every subscription is released.
    const subscribed = (core.subscribe as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(listeners.size).toBe(subscribed);
    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(subscribed);
    expect(listeners.size).toBe(0);
    emit();
  });

  it("shows the error with a retry, and the retry loads the feed", async () => {
    let fail = true;
    const { core } = makeCore({
      recent: async () => {
        if (fail) throw new Error("boom");
        return page([card("c1")]);
      },
    });
    renderPage(core);
    expect(await screen.findByText("Не удалось загрузить записи")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await feedButton("Карточка c1")).toBeTruthy();
  });

  it("shows the loading state", async () => {
    const { core } = makeCore({ recent: () => new Promise<RecentPage>(() => {}) });
    renderPage(core);
    expect(await screen.findByText("Загрузка записей…")).toBeTruthy();
  });
});

describe("empty feed reasons", () => {
  it("no model: says why and links to the model settings", async () => {
    const { core } = makeCore({ status: { providerConfigured: false }, recent: async () => page([]) });
    const { open } = renderPage(core);
    expect(await screen.findByText("Здесь появится, что вы решили и исправили")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Подключить модель" }));
    expect(open).toHaveBeenCalledWith({ screen: "model" });
  });

  it("cards still being written: says so and links to the queue", async () => {
    const job: JobDto = {
      id: "j1",
      type: "card",
      state: "running",
      attempts: 1,
      nextAttemptAt: null,
      blockedReason: null,
      error: null,
      projectId: "p1",
      createdAt: "2026-12-27T10:00:00.000Z",
      updatedAt: "2026-12-27T10:00:00.000Z",
    };
    const { core } = makeCore({ jobs: [job], recent: async () => page([]) });
    const { open } = renderPage(core);
    expect(await screen.findByText("Карточки ещё составляются")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Открыть очередь" }));
    expect(open).toHaveBeenCalledWith({ screen: "status" });
  });

  it("nothing in the period: says so", async () => {
    const { core } = makeCore({ recent: async () => page([]) });
    renderPage(core);
    expect(await screen.findByText("За этот период записей нет")).toBeTruthy();
    // With the default filter an empty feed has no filter to show.
    expect(screen.queryByRole("button", { name: "Решения" })).toBeNull();
  });
});

describe("replacement question", () => {
  const threeQuestions = () => makeCore({ replacements: [replacement("1"), replacement("2"), replacement("3")] });

  it("shows one question with the honest hint and counts the rest", async () => {
    const { core } = threeQuestions();
    renderPage(core);
    const group = await screen.findByRole("group", { name: "Решение изменилось?" });
    expect(
      within(group).getByText(/Модель считает, что новое решение заменяет старое\. Подтвердите, если это так\./),
    ).toBeTruthy();
    expect(within(group).getByText("Старое 1")).toBeTruthy();
    expect(within(group).getByText("Новое 1")).toBeTruthy();
    expect(within(group).getByText("Ещё 2 замены")).toBeTruthy();
    expect(screen.queryByText("Старое 2")).toBeNull();
  });

  it("confirms, shows the status line and then the next question", async () => {
    const { core } = threeQuestions();
    renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "Подтвердить замену" }));
    expect(await screen.findByText("Замена подтверждена. Старое решение осталось в истории.")).toBeTruthy();
    expect(core.confirmSupersedes).toHaveBeenCalledWith("a-1");
    expect(await screen.findByText("Старое 2")).toBeTruthy();
  });

  it("«Открыть карточку» opens the card of the question", async () => {
    const { core } = makeCore({ replacements: [replacement("1")] });
    const { open } = renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "Открыть карточку" }));
    expect(open).toHaveBeenCalledWith({ record: "c-1" });
  });

  it("a failed confirm shows the error and keeps the question", async () => {
    const { core } = makeCore({
      replacements: [replacement("1")],
      confirm: async () => {
        throw new Error("nope");
      },
    });
    renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "Подтвердить замену" }));
    expect(await screen.findByText("Не удалось подтвердить замену. Вопрос остался, попробуйте ещё раз.")).toBeTruthy();
    expect(screen.getByText("Старое 1")).toBeTruthy();
    expect(screen.queryByText("Замена подтверждена. Старое решение осталось в истории.")).toBeNull();
  });
});

describe("side summary", () => {
  it("lists only selected projects and the base counts", async () => {
    const { core } = makeCore({
      projects: [project({ id: "p1", displayName: "atlas-api" }), project({ id: "p2", displayName: "hidden-one", selected: false })],
    });
    renderPage(core);
    const aside = await screen.findByRole("complementary", { name: "Состояние базы" });
    expect(await within(aside).findByText("atlas-api")).toBeTruthy();
    expect(within(aside).queryByText("hidden-one")).toBeNull();
    expect(within(aside).getByText("56")).toBeTruthy();
  });

  it("same-named projects get the folder that tells them apart, with the full path as title", async () => {
    const { core } = makeCore({
      projects: [
        project({ id: "p1", displayName: "pausa-app", canonicalPath: "/home/u/a/pausa-app" }),
        project({ id: "p2", displayName: "pausa-app", canonicalPath: "/home/u/b/pausa-app" }),
      ],
    });
    renderPage(core);
    const aside = await screen.findByRole("complementary", { name: "Состояние базы" });
    expect(await within(aside).findByText("a/pausa-app")).toBeTruthy();
    expect(within(aside).getByText("b/pausa-app").getAttribute("title")).toBe("/home/u/b/pausa-app");
  });

  it("a unique name shows no folder line", async () => {
    const { core } = makeCore({ projects: [project({ id: "p1", displayName: "atlas-api", canonicalPath: "/work/atlas-api" })] });
    renderPage(core);
    const aside = await screen.findByRole("complementary", { name: "Состояние базы" });
    expect(await within(aside).findByText("atlas-api")).toBeTruthy();
    expect(within(aside).queryByTitle("/work/atlas-api")).toBeNull();
  });

  it("labels use only the selected projects shown in the summary", async () => {
    const { core } = makeCore({
      projects: [
        project({ id: "p1", displayName: "pausa-app", canonicalPath: "/home/u/a/pausa-app" }),
        project({ id: "p2", displayName: "pausa-app", canonicalPath: "/home/u/b/pausa-app", selected: false }),
      ],
    });
    renderPage(core);
    const aside = await screen.findByRole("complementary", { name: "Состояние базы" });
    await within(aside).findByText("pausa-app");
    expect(within(aside).queryByTitle("/home/u/a/pausa-app")).toBeNull();
  });

  it("the queue line links to the status screen", async () => {
    const { core } = makeCore({});
    const { open } = renderPage(core);
    fireEvent.click(await screen.findByRole("button", { name: "всё обработано" }));
    expect(open).toHaveBeenCalledWith({ screen: "status" });
  });
});
