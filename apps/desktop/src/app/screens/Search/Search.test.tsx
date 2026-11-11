import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AtomDto,
  ExcerptDto,
  ProjectDto,
  RecordDto,
  SearchHit,
  SearchPage,
  SearchQuery,
} from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Search } from "./Search";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const hit =(o: Partial<SearchHit> = {}): SearchHit => ({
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
    expect(screen.getByRole("link", { name: "Открыть «Проекты и источники»" }).getAttribute("href")).toBe("/projects");
  });

  it("hits from unselected projects stay searchable", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () => page([hit({ title: "Старый проект" })]),
        listProjects: async () => [project({ selected: false })],
      }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByText("Старый проект")).toBeTruthy();
    expect(screen.queryByText("Не выбрано ни одного проекта")).toBeNull();
  });

  it("card hit has AI badge", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () =>
          page([
            hit(),
            hit({ id: "m9", kind: "message", title: "Сообщение", snippet: "Без совпадения", highlights: [], aiGenerated: false }),
          ]),
      }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByText("Решили перейти на FTS5")).toBeTruthy();
    expect(screen.getAllByText("AI")).toHaveLength(1);
    expect(screen.getByText("FTS5", { selector: "mark" })).toBeTruthy();
  });

  it("atom evidence opens source excerpt", async () => {
    const getSourceExcerpt = vi.fn(async (id: string) => excerpt(id, "Цитата про FTS5"));
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () => page([hit()]),
        getRecord: async () => cardRecord(),
        getSourceExcerpt,
      }),
      route: "/search?q=FTS5&id=c1",
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Источник: / }));
    expect(await screen.findByText("Цитируемое сообщение")).toBeTruthy();
    expect(getSourceExcerpt).toHaveBeenCalledWith("m2");
    expect(screen.getByText("Цитата про FTS5").closest("li")?.getAttribute("aria-current")).toBe("true");
  });

  it("unknown date displayed", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({ search: async () => page([hit({ eventAt: null })]) }),
      route: "/search?q=FTS5",
    });
    expect(await screen.findByText("дата неизвестна")).toBeTruthy();
  });

  it("superseded shown only with actuality filter", async () => {
    // Mirrors the core: superseded records come back only when the actuality filter asks for them.
    const search = vi.fn(async (q: SearchQuery) =>
      page([
        hit({ id: "c1" }),
        ...(q.actuality === "current" ? [] : [hit({ id: "c2", title: "Старое решение", superseded: true })]),
      ]),
    );
    const core = createFakeCore({ search });
    const first = renderWithApp(<Search />, { core, route: "/search?q=FTS5" });
    expect(await screen.findByText("Решили перейти на FTS5")).toBeTruthy();
    expect(screen.queryByText("Заменено более новым решением")).toBeNull();
    expect(search.mock.calls.at(-1)?.[0].actuality).toBe("current");
    first.unmount();

    renderWithApp(<Search />, { core, route: "/search?q=FTS5&actuality=all" });
    expect(await screen.findByText("Старое решение")).toBeTruthy();
    expect(screen.getByText("Заменено более новым решением")).toBeTruthy();
  });

  it("message html is not rendered as markup", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () =>
          page([hit({ id: "m1", kind: "message", title: MESSAGE_TEXT, snippet: MESSAGE_TEXT, highlights: [], aiGenerated: false })]),
        getRecord: async () => messageRecord(),
        getSourceExcerpt: async (id: string) => excerpt(id, MESSAGE_TEXT),
      }),
      route: "/search?q=img&id=m1",
    });
    await waitFor(() => expect(screen.getAllByText(MESSAGE_TEXT).length).toBeGreaterThan(0));
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("[onerror]")).toBeNull();
  });

  it("snippet marks only the highlighted range", async () => {
    renderWithApp(<Search />, {
      core: createFakeCore({ search: async () => page([hit()]) }),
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
    renderWithApp(<Search />, { core: createFakeCore({ search }), route: "/search?q=FTS5" });
    expect(await screen.findByText("Найдено: 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
    expect(await screen.findByText("Вторая страница")).toBeTruthy();
  });

  it("submitting the form runs the search with the typed text", async () => {
    const search = vi.fn<(q: SearchQuery) => Promise<SearchPage>>(async () => page([hit({ title: "Найдено по форме" })]));
    renderWithApp(<Search />, { core: createFakeCore({ search }), route: "/search" });
    const input = await screen.findByRole("searchbox", { name: "Запрос" });
    fireEvent.change(input, { target: { value: "  FTS5  " } });
    fireEvent.submit(screen.getByRole("search"));
    expect(await screen.findByText("Найдено по форме")).toBeTruthy();
    expect(search.mock.calls.at(-1)?.[0]?.text).toBe("FTS5");
  });

  it("fresh switch is off by default and sends preferFresh", async () => {
    const search = vi.fn<(q: SearchQuery) => Promise<SearchPage>>(async () => page([]));
    renderWithApp(<Search />, { core: createFakeCore({ search }), route: "/search?q=FTS5" });
    const sw = await screen.findByRole("switch", { name: "Предпочитать свежие" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(search.mock.calls[0]?.[0]?.preferFresh).toBe(false);
    fireEvent.click(sw);
    fireEvent.submit(screen.getByRole("search"));
    await waitFor(() => expect(search.mock.calls.at(-1)?.[0]?.preferFresh).toBe(true));
  });

  it("suggested supersedes link is confirmed from the record", async () => {
    const confirmSupersedes = vi.fn(async () => {});
    const atoms = [atom({ id: "a2", type: "solution", text: "Заменяем", supersedesAtomId: "a1", confirmationStatus: "suggested" })];
    renderWithApp(<Search />, {
      core: createFakeCore({ getRecord: async () => cardRecord({ atoms }), confirmSupersedes }),
      route: "/search?id=c1",
    });
    const note = await screen.findByText("Предложено: заменяет более раннее решение");
    fireEvent.click(within(note.parentElement as HTMLElement).getByRole("button", { name: "Подтвердить" }));
    await waitFor(() => expect(confirmSupersedes).toHaveBeenCalledWith("a2"));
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
    fireEvent.click(screen.getByRole("button", { name: "Найти" }));
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ projectIds: ["p1"] })));
    fireEvent.click(within(chips).getByRole("button", { name: "Убрать «Second Brain»" }));
    expect(screen.queryByRole("list", { name: "Проекты" })).toBeNull();
  });
});
