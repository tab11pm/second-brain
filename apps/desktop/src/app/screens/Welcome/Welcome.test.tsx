import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Routes } from "react-router";
import type { CoreClient, ProjectDto, ProviderSettingsDto, SourceDto } from "@second-brain/plugin-sdk";
import { appRouteElements } from "../../routes";
import { bootTestDemo } from "../../testing/demo-core";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const STEP = {
  projects: "Проекты",
  period: "Период и исключения",
  model: "Модель",
  summary: "Сводка",
};

const app = (core: CoreClient) =>
  renderWithApp(<Routes>{appRouteElements}</Routes>, { core, onboarded: false, route: "/welcome" });

// Stubs for the calls the wizard makes on mount and at the end; a test overrides what it checks.
function wizardCore(o: Partial<CoreClient> = {}): CoreClient {
  return createFakeCore({
    updateProjectSelection: async () => {},
    runSync: async () => {},
    estimateImport: async () => ({ sessions: 1, messages: 4, approxTokens: 900, approxCost: null }),
    ...o,
  });
}

const project = (id: string, o: Partial<ProjectDto> = {}): ProjectDto => ({
  id,
  displayName: `Проект ${id}`,
  canonicalPath: `/work/${id}`,
  sources: [{ sourceId: "claude-code-src", sessionCount: 1 }],
  selected: false,
  importFrom: null,
  exclusions: [],
  recommendation: null,
  isNew: false,
  sessions: [],
  ...o,
});

const source = (diagnostic: SourceDto["diagnostic"]): SourceDto => ({
  id: "claude-code-src",
  pluginId: "claude-code",
  name: "Claude Code",
  root: "/home/u/.claude/projects",
  parserVersion: "1",
  diagnostic,
  sessionCount: 0,
  issues: [],
  lastSuccessAt: null,
});

const SETTINGS: ProviderSettingsDto = {
  pluginId: "openai-compatible",
  baseUrl: "https://demo.invalid/v1",
  model: "demo-model",
  hasKey: false,
  keyStorage: "system",
  timeoutMs: 30000,
  maxInputChars: 2000,
  tokenLimit: null,
  tariff: null,
  configured: false,
};

// Clicks «Далее» and waits for the next step's heading.
async function next(heading: string) {
  fireEvent.click(await screen.findByRole("button", { name: "Далее" }));
  await screen.findByRole("heading", { level: 2, name: heading });
}

async function skipModel() {
  fireEvent.click(await screen.findByRole("button", { name: "Продолжить без модели" }));
  await screen.findByRole("heading", { level: 2, name: STEP.summary });
}

describe("first-run wizard", () => {
  it("no project preselected", async () => {
    app(wizardCore({ listProjects: async () => [project("a"), project("b")] }));
    await next(STEP.projects);
    const boxes = await screen.findAllByRole("checkbox");
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual(["false", "false"]);
  });

  it("start button disabled until a project is selected", async () => {
    app(wizardCore({ listProjects: async () => [project("a")] }));
    await next(STEP.projects);
    await next(STEP.period);
    await next(STEP.model);
    await skipModel();
    const start = await screen.findByRole("button", { name: "Начать импорт" });
    expect((start as HTMLButtonElement).disabled).toBe(true);

    for (const heading of [STEP.model, STEP.period, STEP.projects]) {
      fireEvent.click(screen.getByRole("button", { name: "Назад" }));
      await screen.findByRole("heading", { level: 2, name: heading });
    }
    fireEvent.click((await screen.findAllByRole("checkbox"))[0]!);
    await next(STEP.period);
    await next(STEP.model);
    await skipModel();
    const enabled = await screen.findByRole("button", { name: "Начать импорт" });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);
  });

  it("nothing imported before confirmation", async () => {
    const { boot, repo } = await bootTestDemo();
    app(boot.core);
    await next(STEP.projects);
    fireEvent.click((await screen.findAllByRole("checkbox"))[0]!);
    await next(STEP.period);
    await next(STEP.model);
    // Leaving the period step saved the selection; still nothing was read or queued.
    const dump = await repo.dump();
    expect(dump.projects.some((p) => p.selected)).toBe(true);
    expect(dump.messages).toEqual([]);
    expect(dump.jobs).toEqual([]);
  });

  it("missing source shows manual path and expected description", async () => {
    app(
      wizardCore({
        listSources: async () => [
          source({ status: "not_found", message: "Каталог не найден", expected: "~/.claude/projects" }),
        ],
      }),
    );
    expect(await screen.findByLabelText("Путь к каталогу")).toBeTruthy();
    expect(screen.getByText(/Ожидается: ~\/\.claude\/projects/)).toBeTruthy();
  });

  it("unknown cost shown as неизвестно", async () => {
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })] }));
    await next(STEP.projects);
    await next(STEP.period);
    await next(STEP.model);
    await skipModel();
    expect(await screen.findByText(/неизвестно/)).toBeTruthy();
  });

  it("start import runs sync, marks onboarded and opens status", async () => {
    const runSync = vi.fn(async () => {});
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })], runSync }));
    await next(STEP.projects);
    await next(STEP.period);
    await next(STEP.model);
    await skipModel();
    fireEvent.click(await screen.findByRole("button", { name: "Начать импорт" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Состояние" })).toBeTruthy();
    // One discovery on mount, one for the confirmed import.
    expect(runSync).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem("sb-onboarded")).toBe("1");
  });

  it("configure model reveals the provider form without the key", async () => {
    app(wizardCore({ getProviderSettings: async () => SETTINGS }));
    await next(STEP.projects);
    await next(STEP.period);
    await next(STEP.model);
    fireEvent.click(await screen.findByRole("button", { name: "Настроить модель" }));
    expect(((await screen.findByLabelText("Модель")) as HTMLInputElement).value).toBe("demo-model");
    expect(((await screen.findByLabelText("API-ключ")) as HTMLInputElement).value).toBe("");
  });

  it("onboarded user opening /welcome is sent to status and keeps selection", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    const core = wizardCore({
      listProjects: async () => [project("a", { selected: true })],
      updateProjectSelection,
    });
    renderWithApp(<Routes>{appRouteElements}</Routes>, { core, onboarded: true, route: "/welcome" });
    expect(await screen.findByRole("heading", { level: 1, name: "Состояние" })).toBeTruthy();
    expect(updateProjectSelection).not.toHaveBeenCalled();
  });
});
