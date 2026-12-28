import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Routes } from "react-router";
import type { CoreClient, ProjectDto, ProviderSettingsDto, SourceDto } from "@second-brain/plugin-sdk";
import { appRouteElements } from "../../routes";
import { bootTestDemo } from "../../../demo/test-core";
import { ru } from "../../i18n/ru";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const HEADING = { projects: "Какие проекты запомнить?", model: "Составлять карточки?" };

const app = (core: CoreClient) =>
  renderWithApp(<Routes>{appRouteElements}</Routes>, { core, onboarded: false, route: "/welcome" });

// Stubs for the calls the wizard makes on mount and at the end; a test overrides what it checks.
function wizardCore(o: Partial<CoreClient> = {}): CoreClient {
  return createFakeCore({
    updateProjectSelection: async () => {},
    runSync: async () => {},
    estimateImport: async () => ({ sessions: 1, messages: 4, approxTokens: 900, approxCost: null }),
    getProviderSettings: async () => SETTINGS,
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

const session = (o: Partial<ProjectDto["sessions"][number]> = {}): ProjectDto["sessions"][number] => ({
  id: "s1",
  externalId: "ext-1",
  title: "Сессия про поиск",
  lastActivityAt: null,
  sourceId: "claude-code-src",
  missing: false,
  issue: null,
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

const OK = { status: "ok", message: "", expected: "" } as const;

const SETTINGS: ProviderSettingsDto = {
  pluginId: "openai-compatible",
  baseUrl: "https://demo.invalid/v1",
  model: "demo-model",
  hasKey: false,
  keyStorage: "system",
  timeoutMs: 30000,
  maxInputChars: 2000,
  parallelRequests: 3,
  tokenLimit: null,
  tariff: null,
  configured: false,
  executablePath: "",
  providers: [],
};

// Clicks «Дальше» once the choice is in, and waits for the model step's heading.
async function toModelStep() {
  const next = await screen.findByRole("button", { name: "Дальше" });
  await waitFor(() => expect((next as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(next);
  await screen.findByRole("heading", { level: 1, name: HEADING.model });
}

// Checks a project row by its name (the checkbox's accessible name).
async function check(name: string) {
  fireEvent.click(await screen.findByRole("checkbox", { name }));
}

describe("first-run wizard", () => {
  it("nothing selected by default and Дальше waits for a choice", async () => {
    app(wizardCore({ listProjects: async () => [project("a"), project("b")] }));
    const a = await screen.findByRole("checkbox", { name: "Проект a" });
    expect(a.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("checkbox", { name: "Проект b" }).getAttribute("aria-checked")).toBe("false");
    expect((screen.getByRole("button", { name: "Дальше" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Отметьте хотя бы один проект");
  });

  it("the h1 takes focus again when the step changes", async () => {
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })] }));
    await screen.findByRole("heading", { level: 1, name: HEADING.projects });
    await toModelStep();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: HEADING.model }));
  });

  it("the h1 is shown and focused while discovery is loading", async () => {
    app(wizardCore({ listProjects: () => new Promise<ProjectDto[]>(() => {}) }));
    const title = await screen.findByRole("heading", { level: 1, name: HEADING.projects });
    expect(title.getAttribute("tabindex")).toBe("-1");
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.getByRole("status").textContent).toContain(ru["state.loading"]);
  });

  it("names the sources from listSources in the lead", async () => {
    const codex = { ...source(OK), id: "codex-src", pluginId: "codex", name: "Codex" };
    app(wizardCore({ listProjects: async () => [project("a")], listSources: async () => [source(OK), codex] }));
    expect(await screen.findByText(/Мы нашли историю Claude Code и Codex на этом компьютере/)).toBeTruthy();
  });

  it("nothing imported before confirmation", async () => {
    const { boot, repo } = await bootTestDemo();
    app(boot.core);
    await screen.findByRole("heading", { level: 1, name: HEADING.projects });
    fireEvent.click((await screen.findAllByRole("checkbox"))[0]!);
    await toModelStep();
    // Leaving the first step saved the selection; still nothing was read or queued.
    const dump = await repo.dump();
    expect(dump.projects.some((p) => p.selected)).toBe(true);
    expect(dump.messages).toEqual([]);
    expect(dump.jobs).toEqual([]);
  });

  it("selection is saved before the estimate is read", async () => {
    const order: string[] = [];
    app(
      wizardCore({
        listProjects: async () => [project("a")],
        updateProjectSelection: async (id) => {
          order.push(`save:${id}`);
        },
        estimateImport: async () => {
          order.push("estimate");
          return { sessions: 1, messages: 4, approxTokens: 900, approxCost: null };
        },
      }),
    );
    await check("Проект a");
    await toModelStep();
    expect(order).toEqual(["save:a", "estimate"]);
  });

  it("back keeps the choices", async () => {
    app(wizardCore({ listProjects: async () => [project("a")] }));
    await check("Проект a");
    await toModelStep();
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    await screen.findByRole("heading", { level: 1, name: HEADING.projects });
    expect(screen.getByRole("checkbox", { name: "Проект a" }).getAttribute("aria-checked")).toBe("true");
  });

  it("a failed save is shown as an alert and keeps the first step", async () => {
    app(
      wizardCore({
        listProjects: async () => [project("a")],
        updateProjectSelection: async () => {
          throw new Error("disk full");
        },
      }),
    );
    await check("Проект a");
    fireEvent.click(screen.getByRole("button", { name: "Дальше" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: HEADING.projects })).toBeTruthy();
  });

  it("unknown cost shown as неизвестно", async () => {
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })] }));
    await toModelStep();
    expect(await screen.findByText(/неизвестно/)).toBeTruthy();
  });

  it("discovery runs once; start import runs sync, marks onboarded and opens status", async () => {
    const runSync = vi.fn(async () => {});
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })], runSync }));
    await toModelStep();
    // One discovery on mount, nothing read since.
    expect(runSync).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "Начать импорт" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Обработка" })).toBeTruthy();
    expect(runSync).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem("sb-onboarded")).toBe("1");
  });

  it("choosing a model without a saved provider blocks the import until it is saved", async () => {
    app(wizardCore({ listProjects: async () => [project("a", { selected: true })] }));
    await toModelStep();
    fireEvent.click(await screen.findByRole("radio", { name: /^Подключить модель/ }));
    expect(((await screen.findByLabelText("API-ключ")) as HTMLInputElement).value).toBe("");
    expect(((await screen.findByLabelText("Модель")) as HTMLInputElement).value).toBe("demo-model");
    expect((screen.getByRole("button", { name: "Начать импорт" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Сохраните настройки модели или выберите «Пока без модели»");
  });

  it("a configured provider is named and needs no form", async () => {
    app(
      wizardCore({
        listProjects: async () => [project("a", { selected: true })],
        getProviderSettings: async () => ({ ...SETTINGS, configured: true, hasKey: true }),
      }),
    );
    await toModelStep();
    fireEvent.click(await screen.findByRole("radio", { name: /^Подключить модель/ }));
    expect(await screen.findByText(/Модель уже настроена: demo-model/)).toBeTruthy();
    expect(screen.queryByLabelText("API-ключ")).toBeNull();
    expect((screen.getByRole("button", { name: "Начать импорт" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("preset Последний месяц saves the date one month back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 27, 10));
    const updateProjectSelection = vi.fn(async () => {});
    app(wizardCore({ listProjects: async () => [project("a")], updateProjectSelection }));
    await check("Проект a");
    fireEvent.pointerDown(await screen.findByRole("combobox", { name: "Период: Проект a" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("option", { name: "Последний месяц" }));
    fireEvent.click(screen.getByRole("button", { name: "Дальше" }));
    await screen.findByRole("heading", { level: 1, name: HEADING.model });
    expect(updateProjectSelection).toHaveBeenLastCalledWith("a", {
      selected: true,
      importFrom: "2026-11-27T00:00:00.000Z",
      exclusions: [],
    });
  });

  it("a session excluded on the row is saved as an exclusion before import", async () => {
    const runSync = vi.fn(async () => {});
    const updateProjectSelection = vi.fn(async () => {});
    app(
      wizardCore({
        listProjects: async () => [project("a", { sessions: [session()] })],
        runSync,
        updateProjectSelection,
      }),
    );
    await check("Проект a");
    fireEvent.pointerDown(await screen.findByRole("combobox", { name: "Период: Проект a" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    fireEvent.click(await screen.findByRole("option", { name: "Дата и сессии…" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: /Сессия про поиск/ }));
    await toModelStep();
    expect(updateProjectSelection).toHaveBeenLastCalledWith("a", {
      selected: true,
      importFrom: null,
      exclusions: ["ext-1"],
    });
    // Only discovery has run: the excluded session is not read.
    expect(runSync).toHaveBeenCalledTimes(1);
  });

  it("sources disclosure opens on a bad diagnostic", async () => {
    app(
      wizardCore({
        listProjects: async () => [project("a")],
        listSources: async () => [
          source({ status: "not_found", message: "Каталог не найден", expected: "~/.claude/projects" }),
        ],
      }),
    );
    const toggle = await screen.findByRole("button", { name: "Указать другую папку…" });
    await waitFor(() => expect(toggle.getAttribute("aria-expanded")).toBe("true"));
    expect(await screen.findByLabelText("Путь к каталогу")).toBeTruthy();
    expect(screen.getByText(/Ожидается: ~\/\.claude\/projects/)).toBeTruthy();
  });

  it("sources disclosure stays closed when the sources are found", async () => {
    app(wizardCore({ listProjects: async () => [project("a")], listSources: async () => [source(OK)] }));
    const toggle = await screen.findByRole("button", { name: "Указать другую папку…" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Путь к каталогу")).toBeNull();
  });

  it("onboarded user opening /welcome is sent to status and keeps selection", async () => {
    const updateProjectSelection = vi.fn(async () => {});
    const core = wizardCore({
      listProjects: async () => [project("a", { selected: true })],
      updateProjectSelection,
    });
    renderWithApp(<Routes>{appRouteElements}</Routes>, { core, onboarded: true, route: "/welcome" });
    expect(await screen.findByRole("heading", { level: 1, name: "Обработка" })).toBeTruthy();
    expect(updateProjectSelection).not.toHaveBeenCalled();
  });

  it("only temporary projects: the first-run group is open by default", async () => {
    app(wizardCore({ listProjects: async () => [project("t1", { canonicalPath: "/tmp/run/one" })] }));
    const group = await screen.findByRole("button", { name: "Временные папки: 1" });
    expect(group.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("checkbox", { name: "Проект t1" })).toBeTruthy();
  });

  it("unselected projects in temporary folders are collapsed at the end; a selected one stays listed", async () => {
    app(
      wizardCore({
        listProjects: async () => [
          project("a"),
          project("t1", { canonicalPath: "/tmp/run/one" }),
          project("t2", { canonicalPath: "/tmp/run/two", selected: true }),
        ],
      }),
    );
    const group = await screen.findByRole("button", { name: "Временные папки: 1" });
    expect(group.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: "Проект t1" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Проект t2" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(group);
    expect(screen.getByRole("checkbox", { name: "Проект t1" }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("welcome: codex as the model", () => {
  it("saving Codex without a model enables the start button", async () => {
    const saveProviderSettings = vi.fn(async () => {});
    app(
      wizardCore({
        listProjects: async () => [project("a", { selected: true })],
        getProviderSettings: async () => ({
          ...SETTINGS,
          pluginId: "",
          baseUrl: "",
          model: "",
          configured: false,
          providers: [
            {
              id: "openai-compatible",
              name: "OpenAI-совместимый провайдер",
              auth: "api-key",
              executable: "",
              hasKey: false,
              settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 30000, maxInputChars: 20000, parallelRequests: 3, tokenLimit: null, tariff: null },
            },
            {
              id: "codex-provider",
              name: "Codex (подписка ChatGPT)",
              auth: "none",
              executable: "codex",
              hasKey: false,
              settings: { baseUrl: "", model: "", executablePath: "", timeoutMs: 300000, maxInputChars: 40000, parallelRequests: 3, tokenLimit: null, tariff: null },
            },
          ],
        }),
        saveProviderSettings,
      }),
    );
    await toModelStep();
    fireEvent.click(await screen.findByRole("radio", { name: /^Подключить модель/ }));
    expect((screen.getByRole("button", { name: "Начать импорт" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByRole("radio", { name: "Codex: подписка ChatGPT, без ключа" }));
    fireEvent.click(await screen.findByRole("button", { name: "Сохранить настройки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Понимаю, сохранить" }));
    await waitFor(() => expect(saveProviderSettings).toHaveBeenCalledWith(expect.objectContaining({ pluginId: "codex-provider", model: "" })));
    await waitFor(() => expect((screen.getByRole("button", { name: "Начать импорт" }) as HTMLButtonElement).disabled).toBe(false));
  });
});
