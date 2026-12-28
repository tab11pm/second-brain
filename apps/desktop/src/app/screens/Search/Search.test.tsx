import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Link, Route, Routes, useNavigate } from "react-router";
import { SbError } from "@second-brain/plugin-sdk";
import type {
  AtomDto,
  CoreClient,
  ExcerptDto,
  ProjectDto,
  RecordDto,
  SearchHit,
  SearchPage,
  SearchQuery,
} from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { TitleBar } from "../../layout/TitleBar";
import { Search } from "./Search";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const hit = (o: Partial<SearchHit> = {}): SearchHit => ({
  id: "c1",
  kind: "card",
  title: "Решили перейти на FTS5",
  snippet: "Выбрали FTS5 для поиска",
  highlights: [[8, 12]],
  sourceId: "s1",
  projectId: "p1",
  eventAt: "2026-11-10T10:00:00.000Z",
  aiGenerated: true,
  superseded: false,
  ...o,
});

const page = (items: SearchHit[], o: Partial<SearchPage> = {}): SearchPage => ({
  items,
  total: items.length,
  cursor: null,
  hasMore: false,
  ...o,
});

const project = (o: Partial<ProjectDto> = {}): ProjectDto => ({
  id: "p1",
  displayName: "Second Brain",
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

const atom = (o: Partial<AtomDto> = {}): AtomDto => ({
  id: "a1",
  type: "decision",
  text: "Берём FTS5",
  evidence: [{ messageId: "m2", sessionId: "s1", eventAt: "2026-11-10T10:00:00.000Z" }],
  supersedesAtomId: null,
  confirmationStatus: null,
  ...o,
});

const cardRecord = (o: { atoms?: AtomDto[] } = {}): RecordDto => ({
  kind: "card",
  id: "c1",
  title: "Решили перейти на FTS5",
  summary: "Команда выбрала полнотекстовый поиск.",
  keywords: ["поиск", "FTS5"],
  searchQuestions: [],
  atoms: o.atoms ?? [atom()],
  projectId: "p1",
  sessionId: "s1",
  sourceId: "s1",
  eventAt: "2026-11-10T10:00:00.000Z",
  superseded: false,
  aiGenerated: true,
  processorVersion: "proc-1.2",
  promptVersion: "prompt-7",
  modelId: "demo-model",
  createdAt: "2026-11-10T10:05:00.000Z",
});

const MESSAGE_TEXT = "<img src=x onerror=alert(1)>";

const messageRecord = (): RecordDto => ({
  kind: "message",
  id: "m1",
  sessionId: "s1",
  projectId: "p1",
  sourceId: "s1",
  role: "user",
  text: MESSAGE_TEXT,
  eventAt: null,
  revision: 1,
  aiGenerated: false,
});

const excerpt = (target: string, text: string): ExcerptDto => ({
  targetMessageId: target,
  sessionId: "s1",
  projectId: "p1",
  sourceId: "s1",
  messages: [
    { id: "m1", role: "user", order: 1, text: "Соседнее сообщение", eventAt: null, isTarget: false },
    { id: target, role: "assistant", order: 2, text, eventAt: "2026-11-10T10:00:00.000Z", isTarget: true },
  ],
});

// Hits open a record on the first result, so these tests give the core a record and an excerpt by default.
const coreWith = (o: Partial<CoreClient> = {}) =>
  createFakeCore({
    getRecord: async () => cardRecord(),
    getSourceExcerpt: async (id: string) => excerpt(id, "Цитата про FTS5"),
    ...o,
  });

const resultList = () => screen.findByRole("list", { name: "Результаты" });

describe("search screen", () => {
  it("empty query shows hint, not error", async () => {
    const search = vi.fn(async () => page([]));
    renderWithApp(<Search />, { core: createFakeCore({ search }), route: "/search" });
    expect(await screen.findByText("Введите запрос…")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(search).not.toHaveBeenCalled();
  });

  it("no matches state", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({ search: async () => page([]), listProjects: async () => [project()] }),
      route: "/search?q=zzz",
    });
    expect(await screen.findByText("Совпадений не найдено")).toBeTruthy();
    expect(screen.queryByText("Не выбрано ни одного проекта")).toBeNull();
  });

  it("no selected projects hint links to projects when nothing matches", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({ search: async () => page([]), listProjects: async () => [project({ selected: false })] }),
      route: "/search?q=zzz",
    });
    expect(await screen.findByText("Не выбрано ни одного проекта")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Открыть «Проекты»" }).getAttribute("href")).toBe("/projects");
  });

  it("errors show an alert and the filters stay visible", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () => {
          throw new Error("boom");
        },
      }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Фильтры" })).toBeTruthy();
  });

  it("hits from unselected projects stay searchable", async () => {
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit({ title: "Старый проект" })]),
        listProjects: async () => [project({ selected: false })],
      }),
      route: "/search?q=FTS5",
    });
    expect(within(await resultList()).getByText("Старый проект")).toBeTruthy();
    expect(screen.queryByText("Не выбрано ни одного проекта")).toBeNull();
  });

  it("card hit has AI badge", async () => {
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () =>
          page([
            hit(),
            hit({ id: "m9", kind: "message", title: "Сообщение", snippet: "Без совпадения", highlights: [], aiGenerated: false }),
          ]),
      }),
      route: "/search?q=FTS5",
    });
    const list = await resultList();
    expect(within(list).getByText("Решили перейти на FTS5")).toBeTruthy();
    expect(within(list).getAllByText("AI")).toHaveLength(1);
    expect(within(list).getByText("FTS5", { selector: "mark" })).toBeTruthy();
  });

  it("first result is shown by default when the URL names no record", async () => {
    const getRecord = vi.fn(async (id: string) => ({ ...cardRecord(), id, title: `Запись ${id}` }));
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit({ id: "c1", title: "Первая" }), hit({ id: "c2", title: "Вторая" })]),
        getRecord,
      }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Запись c1" })).toBeTruthy();
    expect(getRecord).toHaveBeenCalledWith("c1");
    expect(getRecord).not.toHaveBeenCalledWith("c2");
    expect(screen.getByRole("link", { name: "Первая" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Вторая" }).getAttribute("aria-current")).toBeNull();
  });

  it("clicking a result switches the record and moves aria-current", async () => {
    const getRecord = vi.fn(async (id: string) => ({ ...cardRecord(), id, title: `Запись ${id}` }));
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit({ id: "c1", title: "Первая" }), hit({ id: "c2", title: "Вторая" })]),
        getRecord,
      }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Запись c1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Вторая" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Запись c2" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Вторая" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Первая" }).getAttribute("aria-current")).toBeNull();
  });

  it("atom evidence opens source excerpt and marks the pill pressed", async () => {
    const getSourceExcerpt = vi.fn(async (id: string) => excerpt(id, `Цитата ${id}`));
    const atoms = [
      atom(),
      atom({ id: "a2", evidence: [{ messageId: "m3", sessionId: "s1", eventAt: "2026-11-12T10:00:00.000Z" }] }),
    ];
    renderWithApp(<Search />, {
      core: coreWith({ search: async () => page([hit()]), getRecord: async () => cardRecord({ atoms }), getSourceExcerpt }),
      route: "/search?q=FTS5&id=c1",
    });
    await waitFor(() => expect(getSourceExcerpt).toHaveBeenCalledWith("m2"));
    const pills = await screen.findAllByRole("button", { name: /^Источник \d: / });
    expect(pills[0]?.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(pills[1]!);
    expect(await screen.findByText("Цитата m3")).toBeTruthy();
    expect(getSourceExcerpt).toHaveBeenCalledWith("m3");
    expect(screen.getByText("Цитата m3").closest("li")?.getAttribute("aria-current")).toBe("true");
    expect(pills[1]?.getAttribute("aria-pressed")).toBe("true");
    expect(pills[0]?.getAttribute("aria-pressed")).toBe("false");
  });

  it("distinct quotes are numbered in atom order and the meta line lists AI and the project", async () => {
    const atoms = [
      atom(),
      atom({ id: "a2", evidence: [{ messageId: "m3", sessionId: "s1", eventAt: "2026-11-10T10:00:00.000Z" }] }),
    ];
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit()]),
        getRecord: async () => cardRecord({ atoms }),
        listProjects: async () => [project()],
      }),
      route: "/search?q=FTS5&id=c1",
    });
    expect(await screen.findByRole("button", { name: "Источник 1: 10.11.2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Источник 2: 10.11.2026" })).toBeTruthy();
    expect(await screen.findByText("Цитируемое сообщение 1")).toBeTruthy();
    expect(screen.getByText("Карточка · AI · Second Brain · 10.11.2026")).toBeTruthy();
  });

  it("prev and next quote step through the card's quotes in atom order", async () => {
    const getSourceExcerpt = vi.fn(async (id: string) => excerpt(id, `Цитата ${id}`));
    const atoms = [
      atom(),
      atom({ id: "a2", evidence: [{ messageId: "m3", sessionId: "s1", eventAt: "2026-11-12T10:00:00.000Z" }] }),
    ];
    renderWithApp(<Search />, {
      core: coreWith({ search: async () => page([hit()]), getRecord: async () => cardRecord({ atoms }), getSourceExcerpt }),
      route: "/search?q=FTS5&id=c1",
    });
    await waitFor(() => expect(getSourceExcerpt).toHaveBeenCalledWith("m2"));
    const prev = await screen.findByRole("button", { name: "Предыдущая цитата" });
    const next = screen.getByRole("button", { name: "Следующая цитата" });
    expect(prev.hasAttribute("disabled")).toBe(true);
    fireEvent.click(next);
    expect(await screen.findByText("Цитата m3")).toBeTruthy();
    expect(next.hasAttribute("disabled")).toBe(true);
    expect(prev.hasAttribute("disabled")).toBe(false);
    fireEvent.click(prev);
    expect(await screen.findByText("Цитата m2")).toBeTruthy();
    expect(prev.hasAttribute("disabled")).toBe(true);
  });

  it("card without evidence says so", async () => {
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit()]),
        getRecord: async () => cardRecord({ atoms: [atom({ evidence: [] })] }),
      }),
      route: "/search?q=FTS5&id=c1",
    });
    expect(await screen.findByText("У этой карточки нет источников.")).toBeTruthy();
  });

  it("unknown date displayed", async () => {
    renderWithApp(<Search />, {
      core: coreWith({ search: async () => page([hit({ eventAt: null })]) }),
      route: "/search?q=FTS5",
    });
    expect((await screen.findAllByText("дата неизвестна")).length).toBeGreaterThan(0);
  });

  it("superseded shown only with actuality filter", async () => {
    // Mirrors the core: superseded records come back only when the actuality filter asks for them.
    const search = vi.fn(async (q: SearchQuery) =>
      page([
        hit({ id: "c1" }),
        ...(q.actuality === "current" ? [] : [hit({ id: "c2", title: "Старое решение", superseded: true })]),
      ]),
    );
    const core = coreWith({ search });
    const first = renderWithApp(<Search />, { core, route: "/search?q=FTS5" });
    const list = await resultList();
    expect(within(list).getByText("Решили перейти на FTS5")).toBeTruthy();
    expect(within(list).queryByText("Заменено более новым решением")).toBeNull();
    expect(search.mock.calls.at(-1)?.[0].actuality).toBe("current");
    first.unmount();

    renderWithApp(<Search />, { core, route: "/search?q=FTS5&actuality=all" });
    const all = await resultList();
    expect(await within(all).findByText("Старое решение")).toBeTruthy();
    expect(within(all).getByText("Заменено более новым решением")).toBeTruthy();
  });

  it("message html is not rendered as markup", async () => {
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () =>
          page([hit({ id: "m1", kind: "message", title: MESSAGE_TEXT, snippet: MESSAGE_TEXT, highlights: [], aiGenerated: false })]),
        getRecord: async () => messageRecord(),
        getSourceExcerpt: async (id: string) => excerpt(id, MESSAGE_TEXT),
      }),
      route: "/search?q=img",
    });
    await waitFor(() => expect(screen.getAllByText(MESSAGE_TEXT).length).toBeGreaterThan(0));
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });

  it("message record shows its text as a message", async () => {
    renderWithApp(<Search />, {
      core: coreWith({
        search: async () => page([hit({ id: "m1", kind: "message", title: "Сообщение", snippet: "x", highlights: [] })]),
        getRecord: async () => messageRecord(),
        getSourceExcerpt: async (id: string) => excerpt(id, "Исходное"),
      }),
      route: "/search?q=img&id=m1",
    });
    expect(await screen.findByRole("heading", { level: 2, name: "Сообщение" })).toBeTruthy();
    expect(screen.getByText(MESSAGE_TEXT, { selector: "p" }).className).toContain("whitespace-pre-wrap");
  });

  it("snippet marks only the highlighted range", async () => {
    renderWithApp(<Search />, {
      core: coreWith({ search: async () => page([hit()]) }),
      route: "/search?q=FTS5",
    });
    const mark = await screen.findByText("FTS5", { selector: "mark" });
    expect(mark.parentElement?.textContent).toBe("Выбрали FTS5 для поиска");
  });

  it("date filters are sent as UTC day bounds", async () => {
    const search = vi.fn<(q: SearchQuery) => Promise<SearchPage>>(async () => page([]));
    renderWithApp(<Search />, {
      core: createFakeCore({ search }),
      route: "/search?q=x&from=2026-11-01&to=2026-11-10",
    });
    await waitFor(() => expect(search).toHaveBeenCalled());
    expect(search.mock.calls[0]?.[0]).toMatchObject({
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-11-10T23:59:59.999Z",
    });
  });

  it("next page uses the cursor", async () => {
    const search = vi.fn(async (q: SearchQuery) =>
      q.cursor === "c2" ? page([hit({ id: "c9", title: "Вторая страница" })]) : page([hit()], { cursor: "c2", hasMore: true, total: 3 }),
    );
    renderWithApp(<Search />, { core: coreWith({ search }), route: "/search?q=FTS5" });
    expect(await screen.findByText("Найдено: 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Дальше" }));
    expect(await within(await resultList()).findByText("Вторая страница")).toBeTruthy();
  });

  it("order select is 'exact first' by default and sends preferFresh", async () => {
    const search = vi.fn<(q: SearchQuery) => Promise<SearchPage>>(async () => page([]));
    renderWithApp(<Search />, { core: createFakeCore({ search }), route: "/search?q=FTS5" });
    const trigger = await screen.findByRole("combobox", { name: "Порядок" });
    expect(search.mock.calls[0]?.[0]?.preferFresh).toBe(false);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("option", { name: "Сначала свежие" }));
    await waitFor(() => expect(search.mock.calls.at(-1)?.[0]?.preferFresh).toBe(true));
    expect(screen.queryByRole("button", { name: "Применить фильтры" })).toBeNull();
  });

  it("suggested supersedes link is confirmed from the record", async () => {
    const confirmSupersedes = vi.fn(async () => {});
    const atoms = [atom({ id: "a2", type: "solution", text: "Заменяем", supersedesAtomId: "a1", confirmationStatus: "suggested" })];
    renderWithApp(<Search />, {
      core: coreWith({ search: async () => page([hit()]), getRecord: async () => cardRecord({ atoms }), confirmSupersedes }),
      route: "/search?q=FTS5&id=c1",
    });
    const note = await screen.findByText("Предложено: заменяет более раннее решение");
    fireEvent.click(within(note.parentElement as HTMLElement).getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(confirmSupersedes).toHaveBeenCalledWith("a2"));
  });

  it("'Ещё фильтры' is closed by default and opens to show the date filters", async () => {
    renderWithApp(<Search />, { core: createFakeCore(), route: "/search?q=x" });
    const more = await screen.findByRole("button", { name: "Ещё фильтры" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("С даты")).toBeNull();
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("С даты")).toBeTruthy();
  });

  it("'Ещё фильтры' opens when a date filter is in the URL and counts the active ones", async () => {
    renderWithApp(<Search />, { core: createFakeCore(), route: "/search?q=x&from=2026-11-01" });
    const more = await screen.findByRole("button", { name: /^Ещё фильтры/ });
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.textContent).toContain("· 1");
    expect(screen.getByLabelText("С даты")).toBeTruthy();
  });

  it("picked project becomes a removable chip and filters the search", async () => {
    const search = vi.fn<(q: SearchQuery) => Promise<SearchPage>>(async () => page([]));
    renderWithApp(<Search />, {
      core: createFakeCore({ search, listProjects: async () => [project()] }),
      route: "/search?q=fts",
    });
    // The select stays disabled until the project list has loaded.
    const trigger = await screen.findByRole("combobox", { name: "Проекты" });
    await waitFor(() => expect(trigger.hasAttribute("disabled")).toBe(false));
    fireEvent.pointerDown(trigger, {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("option", { name: "Second Brain" }));
    const chips = screen.getByRole("list", { name: "Проекты" });
    expect(within(chips).getByText("Second Brain")).toBeTruthy();
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ projectIds: ["p1"] })));
    fireEvent.click(within(chips).getByRole("button", { name: "Убрать «Second Brain»" }));
    expect(screen.queryByRole("list", { name: "Проекты" })).toBeNull();
  });
  it("an id without text shows the record and its source, the hint on the left, and no result list", async () => {
    const search = vi.fn(async () => page([]));
    const getSourceExcerpt = vi.fn(async (id: string) => excerpt(id, "Цитата про FTS5"));
    renderWithApp(<Search />, { core: coreWith({ search, getSourceExcerpt }), route: "/search?id=c1" });
    expect(await screen.findByRole("heading", { level: 2, name: "Решили перейти на FTS5" })).toBeTruthy();
    expect(await screen.findByText("Цитата про FTS5")).toBeTruthy();
    expect(getSourceExcerpt).toHaveBeenCalledWith("m2");
    expect(screen.getByText("Введите запрос…")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Результаты" })).toBeNull();
    expect(screen.queryByText(/Найдено/)).toBeNull();
    expect(search).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Поиск" }));
  });

  it("an unknown id shows the not-found error in the record pane and no source", async () => {
    const getSourceExcerpt = vi.fn(async (id: string) => excerpt(id, "Цитата"));
    renderWithApp(<Search />, {
      core: coreWith({
        getRecord: async () => {
          throw new SbError({ code: "not_found", message: "Запись не найдена", retryable: false });
        },
        getSourceExcerpt,
      }),
      route: "/search?id=zzz",
    });
    expect(await screen.findByText("Объект не найден.")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(getSourceExcerpt).not.toHaveBeenCalled();
    expect(screen.getByText("Введите запрос…")).toBeTruthy();
  });

  it("typing a query after an id selects the first hit, not the old record", async () => {
    const getRecord = vi.fn(async (id: string) => ({ ...cardRecord(), id, title: `Запись ${id}` }));
    const search = vi.fn(async () => page([hit({ id: "c2", title: "Первая" }), hit({ id: "c3", title: "Вторая" })]));
    renderWithApp(
      <>
        <TitleBar />
        <Search />
      </>,
      { core: coreWith({ getRecord, search }), route: "/search?id=c1" },
    );
    expect(await screen.findByRole("heading", { level: 2, name: "Запись c1" })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Запрос" }), { target: { value: "FTS5" } });
    fireEvent.submit(screen.getByRole("search"));
    expect(await screen.findByRole("heading", { level: 2, name: "Запись c2" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Первая" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: "Вторая" }).getAttribute("aria-current")).toBeNull();
  });

  it("back from an opened record returns to the page that opened it", async () => {
    function Back() {
      const navigate = useNavigate();
      return (
        <button type="button" onClick={() => navigate(-1)}>
          Назад
        </button>
      );
    }
    renderWithApp(
      <Routes>
        <Route
          path="/p/dashboard"
          element={
            <>
              <h1>Обзор</h1>
              <Link to="/search?id=c1">Открыть</Link>
            </>
          }
        />
        <Route
          path="/search"
          element={
            <>
              <Back />
              <Search />
            </>
          }
        />
      </Routes>,
      { core: coreWith(), route: "/p/dashboard" },
    );
    fireEvent.click(screen.getByRole("link", { name: "Открыть" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Решили перейти на FTS5" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Обзор" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: "Поиск" })).toBeNull();
  });
});
