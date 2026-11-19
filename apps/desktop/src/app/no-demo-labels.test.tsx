import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Routes } from "react-router";
import type { CoreClient, PluginDto, ProjectDto, ProviderSettingsDto, UsageSummary } from "@second-brain/plugin-sdk";
import { ru } from "./i18n/ru";
import { appRouteElements } from "./routes";
import { createFakeCore, createFakeShell, renderWithApp } from "./testing/fake-core";
import { Status } from "./screens/Status/Status";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const SETTINGS: ProviderSettingsDto = {
  pluginId: "openai-compatible",
  baseUrl: "http://localhost:1234/v1",
  model: "local",
  hasKey: false,
  keyStorage: "system",
  timeoutMs: 30000,
  maxInputChars: 8000,
  tokenLimit: null,
  tariff: null,
  configured: false,
};
const USAGE: UsageSummary = { inputTokens: 0, outputTokens: 0, cost: null };
const PLUGIN: PluginDto = {
  id: "example",
  name: "Пример плагина",
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  capabilities: ["ui-page"],
  state: "enabled",
  error: null,
  builtIn: false,
  description: "",
  author: "Second Brain (пример)",
  license: "MIT",
  navLabel: null,
};

const PROJECT: ProjectDto = {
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
};

// Electron: no simulator, no MCP sandbox, a bridge instead. Each screen waits for something its data
// (or its static content) puts on the page, so the empty body cannot pass the check.
const SCREENS: { path: string; heading: string; core?: Partial<CoreClient>; ready: () => Promise<unknown> }[] = [
  { path: "/status", heading: ru["nav.status"]!, ready: () => screen.findByText(ru["status.queue.running"]!) },
  {
    path: "/search?q=zzz",
    heading: ru["nav.search"]!,
    core: { listProjects: async () => [PROJECT] },
    ready: () => screen.findByText("Совпадений не найдено"),
  },
  {
    path: "/projects",
    heading: ru["nav.projects"]!,
    core: { listProjects: async () => [PROJECT] },
    ready: () => screen.findByRole("region", { name: "Выбранные" }),
  },
  {
    path: "/plugins",
    heading: ru["nav.plugins"]!,
    core: { listPlugins: async () => [PLUGIN] },
    ready: () => screen.findByRole("heading", { level: 2, name: PLUGIN.name }),
  },
  { path: "/model", heading: ru["nav.model"]!, ready: () => screen.findByLabelText(ru["provider.key"]!) },
  { path: "/mcp", heading: ru["nav.mcp"]!, ready: () => screen.findByText(ru["mcp.later"]!) },
  { path: "/data", heading: ru["nav.data"]!, ready: () => screen.findByLabelText("Восстановить из файла") },
];

describe.each(SCREENS)("$path without the demo", ({ path, heading, core, ready }) => {
  it("shows no demo labels", async () => {
    renderWithApp(<Routes>{appRouteElements}</Routes>, {
      route: path,
      simulator: null,
      mcp: null,
      shell: createFakeShell(),
      core: createFakeCore({ getProviderSettings: async () => SETTINGS, getUsage: async () => USAGE, ...core }),
    });
    await screen.findByRole("heading", { level: 1, name: heading });
    await ready();
    expect(document.body.textContent).not.toMatch(/демо/i);
  });
});

// The first-run wizard and the model form: their text must not mention the demo, and the form starts empty.
const DEMO_WORDS = /демо|IndexedDB|браузер|demo\.invalid/i;
const BLANK_SETTINGS: ProviderSettingsDto = { ...SETTINGS, baseUrl: "", model: "" };

describe("no demo in the real app's first run and model form", () => {
  it("wizard shows no demo wording through the model step", async () => {
    renderWithApp(<Routes>{appRouteElements}</Routes>, {
      route: "/welcome",
      onboarded: false,
      simulator: null,
      mcp: null,
      shell: createFakeShell(),
      core: createFakeCore({ getProviderSettings: async () => BLANK_SETTINGS, runSync: async () => {} }),
    });
    await screen.findByRole("heading", { level: 2, name: ru["welcome.step.1"]! });
    expect(document.body.textContent).not.toMatch(DEMO_WORDS);
    for (const step of [2, 3, 4]) {
      fireEvent.click(screen.getByRole("button", { name: ru["welcome.next"]! }));
      await screen.findByRole("heading", { level: 2, name: ru[`welcome.step.${step}`]! });
    }
    fireEvent.click(await screen.findByRole("button", { name: ru["welcome.setupModel"]! }));
    const baseUrl = (await screen.findByLabelText(ru["provider.baseUrl"]!)) as HTMLInputElement;
    expect(baseUrl.value).toBe("");
    expect(document.body.textContent).not.toMatch(DEMO_WORDS);
  });

  it("model screen starts with an empty base URL", async () => {
    renderWithApp(<Routes>{appRouteElements}</Routes>, {
      route: "/model",
      simulator: null,
      mcp: null,
      shell: createFakeShell(),
      core: createFakeCore({ getProviderSettings: async () => BLANK_SETTINGS }),
    });
    const baseUrl = (await screen.findByLabelText(ru["provider.baseUrl"]!)) as HTMLInputElement;
    expect(baseUrl.value).toBe("");
    expect(document.body.textContent).not.toMatch(DEMO_WORDS);
    fireEvent.click(screen.getByRole("button", { name: ru["provider.save"]! }));
    await screen.findByText(ru["provider.warning.title"]!);
    expect(document.body.textContent).not.toMatch(DEMO_WORDS);
  });
});

describe("demo boot", () => {
  it("still shows the demo status line", () => {
    renderWithApp(<Status />, { route: "/status" });
    expect(screen.getByText(ru["status.demo"]!)).toBeTruthy();
  });
});
