import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient, ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Projects } from "./Projects";
import { TemporaryGroup } from "./TemporaryGroup";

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

const renderProjects = (o: Partial<CoreClient>, route = "/projects") =>
  renderWithApp(<Projects />, { core: createFakeCore(o), route });

describe("projects screen", () => {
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
    expect(selected.getByText("Codex (демо)")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Рекомендуемые" })).getByText("Claude Code (демо)")).toBeTruthy();
  });

  it("new project is listed unselected with reason, and recommended comes first", async () => {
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
    expect(recommended.getByText("10.11.2026")).toBeTruthy();
    expect(recommended.getByText("2 КБ")).toBeTruthy();
    expect(recommended.getByRole("checkbox", { name: "Новый проект" }).getAttribute("aria-checked")).toBe("false");
    expect(within(screen.getByRole("region", { name: "Выбранные" })).queryByText("Новый проект")).toBeNull();
    expect(screen.getAllByRole("region").map((r) => r.querySelector("h2")?.textContent)).toEqual([
      "Рекомендуемые",
      "Выбранные",
    ]);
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

  it("the row link opens the project named in ?id, and an unknown id falls back", async () => {
    const listProjects = async () => [project(), project({ id: "p2", displayName: "Проект Б" })];
    renderProjects({ listProjects }, "/projects?id=p2");
    expect(await screen.findByRole("heading", { level: 2, name: "Проект Б" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Проект Б/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("link", { name: /Проект А/ }).getAttribute("aria-current")).toBeNull();
  });

  it("an unknown id shows the first selected project", async () => {
    renderProjects({ listProjects: async () => [project(), project({ id: "p2", displayName: "Проект Б" })] }, "/projects?id=nope");
    expect(await screen.findByRole("heading", { level: 2, name: "Проект А" })).toBeTruthy();
  });

  it("an unselected project offers to select it", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    renderProjects(
      { listProjects: async () => [project(), project({ id: "p2", displayName: "Проект Б", selected: false })], updateProjectSelection },
      "/projects?id=p2",
    );
    expect(await screen.findByText("Проект не выбран: его сессии не читаются.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Выбрать проект" }));
    await waitFor(() =>
      expect(updateProjectSelection).toHaveBeenCalledWith("p2", { selected: true, importFrom: null, exclusions: [] }),
    );
  });

  it("merge requires confirmation", async () => {
    const mergeProjects = vi.fn(async () => {});
    renderProjects({
      listProjects: async () => [project(), project({ id: "p2", displayName: "Проект Б", selected: false })],
      mergeProjects,
    });
    const trigger = await screen.findByRole("combobox", { name: "Объединить с…" });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("option", { name: "Проект Б" }));
    fireEvent.click(screen.getByRole("button", { name: "Объединить" }));

    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Сессии проекта Проект Б будут перенесены в Проект А; автоматически проекты не объединяются.")).toBeTruthy();
    expect(mergeProjects).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Объединить" }));
    await waitFor(() => expect(mergeProjects).toHaveBeenCalledWith("p1", "p2"));
  });

  it("a twin folder in another source is merged from the twin box after confirmation", async () => {
    const mergeProjects = vi.fn(async () => {});
    renderProjects({
      listProjects: async () => [
        project(),
        project({ id: "p2", displayName: "Проект Б", selected: false, canonicalPath: "/work/a", sources: [{ sourceId: "other", sessionCount: 1 }] }),
      ],
      listSources: async () => [source({ id: "other", name: "Codex (демо)" })],
      mergeProjects,
    });
    expect(await screen.findByText("Эта же папка есть в Codex (демо). Можно вести их как один проект.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Объединить…" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText("Сессии проекта Проект Б будут перенесены в Проект А; автоматически проекты не объединяются.")).toBeTruthy();
    expect(mergeProjects).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Объединить" }));
    await waitFor(() => expect(mergeProjects).toHaveBeenCalledWith("p1", "p2"));
  });

  it("save is enabled only after a change; unchecking a session excludes it and the date appears only in date mode", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    renderProjects({ listProjects: async () => [project({ sessions: [session()] })], updateProjectSelection });
    const save = await screen.findByRole("button", { name: "Сохранить" });
    expect(save.hasAttribute("disabled")).toBe(true);
    expect(screen.queryByLabelText("Дата начала")).toBeNull();

    fireEvent.click(screen.getByLabelText("С даты"));
    fireEvent.change(screen.getByLabelText("Дата начала"), { target: { value: "2026-11-01" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Сессия про поиск" }));
    expect(screen.getByText("Есть несохранённые изменения")).toBeTruthy();
    expect(screen.getByText("берём 0 из 1")).toBeTruthy();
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
    fireEvent.click(await screen.findByRole("button", { name: "Удалить: Сессия про поиск" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/Сессия может быть импортирована снова/)).toBeTruthy();
    expect(deleteSession).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Удалить и исключить" }));
    await waitFor(() => expect(deleteSession).toHaveBeenCalledWith("s1", { exclude: true }));
  });

  it("delete from the knowledge base keeps the session out of exclusions", async () => {
    const deleteSession = vi.fn(async () => {});
    renderProjects({ listProjects: async () => [project({ sessions: [session()] })], deleteSession });
    fireEvent.click(await screen.findByRole("button", { name: "Удалить: Сессия про поиск" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Удалить из базы" }));
    await waitFor(() => expect(deleteSession).toHaveBeenCalledWith("s1", { exclude: false }));
  });

  it("no projects shows the empty state with a link to the sources", async () => {
    renderProjects({ listProjects: async () => [] });
    const link = await screen.findByRole("link", { name: "Проверить источники" });
    expect(link.getAttribute("href")).toBe("/settings/sources");
  });

  it("same-named projects show the folder that tells them apart, and the checkbox name says it too", async () => {
    renderProjects({
      listProjects: async () => [
        project({ id: "a", displayName: "project", canonicalPath: "/home/u/a3f9/project", selected: false }),
        project({ id: "b", displayName: "Project", canonicalPath: "/home/u/b71c/project", selected: false }),
      ],
    });
    expect(await screen.findByRole("checkbox", { name: "project, a3f9/project" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Project, b71c/project" })).toBeTruthy();
    expect(screen.getByText("a3f9/project").getAttribute("title")).toBe("/home/u/a3f9/project");
  });

  it("one folder known from two sources keeps the plain name on both rows", async () => {
    renderProjects({
      listProjects: async () => [
        project({ id: "codex", displayName: "atlas-api", selected: true, canonicalPath: "/home/u/atlas-api" }),
        project({ id: "claude", displayName: "atlas-api", selected: false, canonicalPath: "/home/u/atlas-api" }),
      ],
    });
    expect(await screen.findAllByRole("checkbox", { name: "atlas-api" })).toHaveLength(2);
  });

  it("unselected projects in temporary folders are collapsed at the end of the recommended list", async () => {
    renderProjects(
      {
        listProjects: async () => [
          project({ id: "a", displayName: "Проект А", selected: false, canonicalPath: "/work/a" }),
          project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" }),
          project({ id: "t2", displayName: "Черновик 2", selected: false, canonicalPath: "/var/folders/ab/T/two" }),
        ],
      },
      "/projects?id=a",
    );
    const group = await screen.findByRole("button", { name: "Временные папки: 2" });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: "Черновик" })).toBeNull();
    const plain = screen.getByRole("checkbox", { name: "Проект А" });
    expect(plain.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A native button: Enter and Space toggle it in the browser, and it takes focus like any control.
    expect(group.tagName).toBe("BUTTON");
    group.focus();
    expect(document.activeElement).toBe(group);
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Черновик" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Черновик 2" })).toBeTruthy();
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: "Черновик" })).toBeNull();
  });

  it("the active project inside a temporary group opens the group", async () => {
    renderProjects(
      {
        listProjects: async () => [
          project({ id: "a", displayName: "Проект А", selected: false, canonicalPath: "/work/a" }),
          project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" }),
        ],
      },
      "/projects?id=t1",
    );
    const group = await screen.findByRole("button", { name: "Временные папки: 1" });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Черновик" })).toBeTruthy();
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
  });

  it("a temporary folder is not the default active project while another project exists", async () => {
    renderProjects(
      {
        listProjects: async () => [
          project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" }),
          project({ id: "a", displayName: "Проект А", selected: false, canonicalPath: "/work/a" }),
        ],
      },
      "/projects",
    );
    expect(await screen.findByRole("heading", { level: 2, name: "Проект А" })).toBeTruthy();
  });

  it("alone, a temporary project is the default active project", async () => {
    renderProjects(
      { listProjects: async () => [project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" })] },
      "/projects",
    );
    expect(await screen.findByRole("heading", { level: 2, name: "Черновик" })).toBeTruthy();
  });

  it("a new temporary project alone does not move the recommended section first", async () => {
    renderProjects(
      {
        listProjects: async () => [
          project({ id: "s", displayName: "Выбранный", selected: true, canonicalPath: "/work/s" }),
          project({ id: "t", displayName: "Черновик", selected: false, isNew: true, canonicalPath: "/tmp/run/t" }),
        ],
      },
      "/projects?id=s",
    );
    const selected = await screen.findByRole("heading", { level: 2, name: "Выбранные" });
    const recommended = screen.getByRole("heading", { level: 2, name: "Рекомендуемые" });
    expect(selected.compareDocumentPosition(recommended) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("only temporary projects: the group is open by default, so the single row is reachable", async () => {
    renderProjects({
      listProjects: async () => [project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" })],
    }, "/projects");
    const button = await screen.findByRole("button", { name: "Временные папки: 1" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Черновик" })).toBeTruthy();
  });

  it("the user's click wins over the active project; a new active project inside reopens the group", async () => {
    const rows = [
      project({ id: "a", displayName: "Проект А", selected: false, canonicalPath: "/work/a" }),
      project({ id: "t1", displayName: "Черновик", selected: false, canonicalPath: "/tmp/run/one" }),
      project({ id: "t2", displayName: "Черновик 2", selected: false, canonicalPath: "/tmp/run/two" }),
    ];
    renderProjects({ listProjects: async () => rows }, "/projects?id=t1");
    const group = await screen.findByRole("button", { name: "Временные папки: 2" });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(group);
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: /Черновик/ })).toBeNull();
  });
});

describe("TemporaryGroup", () => {
  const group = (active: string | null, alone = false) => (
    <TemporaryGroup count={1} active={active} alone={alone}>
      <li>row</li>
    </TemporaryGroup>
  );

  it("opens by itself for an active project inside, closes on click, and reopens for another active project inside", () => {
    const { rerender, getByRole } = render(group("t1"));
    const button = getByRole("button", { name: "Временные папки: 1" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    rerender(group("t2"));
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("stays closed with no active project inside until the user opens it", () => {
    const { getByRole } = render(group(null));
    const button = getByRole("button", { name: "Временные папки: 1" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("opens by default when alone, and a click still closes it", () => {
    const { getByRole } = render(group(null, true));
    const button = getByRole("button", { name: "Временные папки: 1" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
