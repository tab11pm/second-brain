import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient, ProjectDto, SourceDto, TombstoneDto } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Projects } from "./Projects";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const project = (o: Partial<ProjectDto> = {}): ProjectDto => ({
  id: "p1",
  displayName: "Проект А",
  canonicalPath: "/work/a",
  sources: [{ sourceId: "src", sessionCount: 1 }],
  selected: true,
  importFrom: null,
  exclusions: [],
  recommendation: null,
  isNew: false,
  sessions: [],
  ...o,
});

const session = (o: Partial<ProjectDto["sessions"][number]> = {}): ProjectDto["sessions"][number] => ({
  id: "s1",
  externalId: "ext-1",
  title: "Сессия про поиск",
  lastActivityAt: null,
  sourceId: "src",
  missing: false,
  issue: null,
  ...o,
});

const source = (o: Partial<SourceDto> = {}): SourceDto => ({
  id: "src",
  pluginId: "claude-code",
  name: "Claude Code",
  root: "/home/u/.claude/projects",
  parserVersion: "1",
  diagnostic: { status: "ok", message: "", expected: "" },
  sessionCount: 1,
  issues: [],
  lastSuccessAt: null,
  ...o,
});

const tombstone = (o: Partial<TombstoneDto> = {}): TombstoneDto => ({
  id: "t1",
  scope: "session",
  sourceId: "src",
  externalId: "ext-9",
  reason: "user",
  createdAt: "2026-11-10T10:00:00.000Z",
  ...o,
});

const renderProjects = (o: Partial<CoreClient>) =>
  renderWithApp(<Projects />, { core: createFakeCore(o), route: "/projects" });

describe("projects and sources screen", () => {
  it("two rows of one project name say which source each came from", async () => {
    renderProjects({
      listProjects: async () => [
        project({ id: "codex", displayName: "atlas-api", selected: true, sources: [{ sourceId: "codex", sessionCount: 3 }] }),
        project({ id: "claude", displayName: "atlas-api", selected: false, sources: [{ sourceId: "claude", sessionCount: 2 }] }),
      ],
      listSources: async () => [
        source({ id: "codex", name: "Codex (демо)" }),
        source({ id: "claude", name: "Claude Code (демо)" }),
      ],
    });
    const selected = within(await screen.findByRole("region", { name: "Выбранные" }));
    expect(selected.getByText("Источник: Codex (демо)")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Рекомендуемые" })).getByText("Источник: Claude Code (демо)")).toBeTruthy();
  });

  it("new project is listed unselected with reason", async () => {
    renderProjects({
      listProjects: async () => [
        project({
          id: "new",
          displayName: "Новый проект",
          selected: false,
          isNew: true,
          recommendation: {
            reason: "recent_activity",
            sourceId: "src",
            lastActivityAt: "2026-11-10T10:00:00.000Z",
            sizeBytes: 2048,
          },
        }),
      ],
    });
    const recommended = within(await screen.findByRole("region", { name: "Рекомендуемые" }));
    expect(recommended.getByText("Новый")).toBeTruthy();
    expect(recommended.getByText(/Недавняя активность:.*· 2 КБ/)).toBeTruthy();
    expect(recommended.getByRole("checkbox", { name: "Новый проект" }).getAttribute("aria-checked")).toBe("false");
    expect(within(screen.getByRole("region", { name: "Выбранные" })).queryByText("Новый проект")).toBeNull();
  });

  it("unselect explains knowledge is kept", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    renderProjects({ listProjects: async () => [project()], updateProjectSelection });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Проект А" }));
    await waitFor(() =>
      expect(updateProjectSelection).toHaveBeenCalledWith("p1", { selected: false, importFrom: null, exclusions: [] }),
    );
    expect(
      await screen.findByText(
        "Импорт остановлен. Уже сохранённые знания проекта остаются доступны в поиске и MCP; удалить их можно отдельно.",
      ),
    ).toBeTruthy();
  });

  it("merge requires confirmation", async () => {
    const mergeProjects = vi.fn(async () => {});
    renderProjects({
      listProjects: async () => [project(), project({ id: "p2", displayName: "Проект Б", selected: false })],
      mergeProjects,
    });
    const selected = within(await screen.findByRole("region", { name: "Выбранные" }));
    const trigger = selected.getAllByRole("combobox")[0]!;
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("option", { name: "Проект Б" }));
    fireEvent.click(selected.getByRole("button", { name: "Объединить" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Сессии проекта Проект Б будут перенесены в Проект А; автоматически проекты не объединяются.")).toBeTruthy();
    expect(mergeProjects).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Объединить" }));
    await waitFor(() => expect(mergeProjects).toHaveBeenCalledWith("p1", "p2"));
  });

  it("source issue shown per kind", async () => {
    renderProjects({
      listSources: async () => [
        source({
          id: "a",
          name: "Источник A",
          diagnostic: { status: "not_found", message: "нет", expected: "~/.claude/projects" },
          issues: [
            { kind: "unknown_format", locator: "a.jsonl", detail: "" },
            { kind: "access_denied", locator: "b.jsonl", detail: "" },
          ],
        }),
        source({
          id: "b",
          name: "Источник B",
          diagnostic: { status: "access_denied", message: "нет доступа", expected: "" },
          issues: [
            { kind: "incomplete_record", locator: "c.jsonl", detail: "" },
            { kind: "truncated", locator: "d.jsonl", detail: "" },
          ],
        }),
        source({
          id: "c",
          name: "Источник C",
          diagnostic: { status: "unknown_format", message: "формат", expected: "" },
        }),
      ],
    });
    expect(await screen.findByText("Источник не найден")).toBeTruthy();
    expect(screen.getByText("Нет доступа к каталогу")).toBeTruthy();
    expect(screen.getByText("Неизвестный формат каталога")).toBeTruthy();
    expect(screen.getByText("Неизвестный формат записи")).toBeTruthy();
    expect(screen.getByText("Нет доступа к файлу")).toBeTruthy();
    expect(screen.getByText("Неполная запись")).toBeTruthy();
    expect(screen.getByText("Файл стал короче — перечитан с начала")).toBeTruthy();
  });

  it("saving the period sends the chosen date and exclusions", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    renderProjects({ listProjects: async () => [project({ sessions: [session()] })], updateProjectSelection });
    fireEvent.click(await screen.findByLabelText("С даты"));
    fireEvent.change(screen.getByLabelText("Дата начала"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByLabelText("Исключить: Сессия про поиск"));
    fireEvent.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(updateProjectSelection).toHaveBeenCalledWith("p1", {
        selected: true,
        importFrom: "2026-11-01T00:00:00.000Z",
        exclusions: ["ext-1"],
      }),
    );
  });

  it("missing session shows that the source file is not found", async () => {
    renderProjects({ listProjects: async () => [project({ sessions: [session({ missing: true })] })] });
    expect(await screen.findByText("Исходный файл не найден")).toBeTruthy();
  });

  it("delete and exclude asks first, then calls deleteSession with exclude", async () => {
    const deleteSession = vi.fn(async () => {});
    renderProjects({ listProjects: async () => [project({ sessions: [session()] })], deleteSession });
    fireEvent.click(await screen.findByRole("button", { name: "Удалить и исключить: Сессия про поиск" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/Уже созданные резервные копии не изменяются/)).toBeTruthy();
    expect(deleteSession).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Удалить и исключить" }));
    await waitFor(() => expect(deleteSession).toHaveBeenCalledWith("s1", { exclude: true }));
  });

  it("applying a source path sets the root and syncs that source", async () => {
    const calls: string[] = [];
    const setSourceRoot = vi.fn(async () => {
      calls.push("root");
    });
    const runSync = vi.fn(async () => {
      calls.push("sync");
    });
    renderProjects({ listSources: async () => [source()], setSourceRoot, runSync });
    fireEvent.change(await screen.findByLabelText("Путь к каталогу"), { target: { value: " /data/claude " } });
    fireEvent.click(screen.getByRole("button", { name: "Применить путь" }));
    await waitFor(() => expect(runSync).toHaveBeenCalledWith({ sourceId: "src" }));
    expect(setSourceRoot).toHaveBeenCalledWith("src", "/data/claude");
    expect(calls).toEqual(["root", "sync"]);
  });

  it("removing an exclusion calls removeTombstone and says the next sync re-imports", async () => {
    const removeTombstone = vi.fn(async () => {});
    renderProjects({ listTombstones: async () => [tombstone()], removeTombstone });
    fireEvent.click(await screen.findByRole("button", { name: "Снять исключение" }));
    await waitFor(() => expect(removeTombstone).toHaveBeenCalledWith("t1"));
    expect(screen.getByText(/вернётся при следующей синхронизации/)).toBeTruthy();
  });
});
