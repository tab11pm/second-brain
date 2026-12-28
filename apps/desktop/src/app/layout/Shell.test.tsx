import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginDto, PluginManifest, PluginModule } from "@second-brain/plugin-sdk";
import type { HostState } from "@second-brain/core-host/bridge";
import { Routes } from "react-router";
import { appRouteElements } from "../routes";
import { act } from "@testing-library/react";
import { createFakeCore, createFakeShell, renderWithApp } from "../testing/fake-core";
import { ru } from "../i18n/ru";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const app = (o: Parameters<typeof renderWithApp>[1] = {}) =>
  renderWithApp(<Routes>{appRouteElements}</Routes>, o);

const plugin = (id: string, state: PluginDto["state"]) => ({ id, name: id, state }) as PluginDto;
const uiModule = (id: string, navLabel: string, Component: () => ReactNode): PluginModule => ({
  manifest: { id } as PluginManifest,
  uiPage: { navLabel, Component },
});

describe("app shell", () => {
  it("menu lists search, projects and enabled plugin pages, then status and settings", async () => {
    const core = createFakeCore({
      listPlugins: async () => [plugin("dashboard", "enabled"), plugin("hidden", "disabled")],
    });
    const modules = [
      uiModule("dashboard", "Дашборд", () => <p>dashboard</p>),
      uiModule("hidden", "Скрытая", () => <p>hidden</p>),
    ];
    app({ core, route: "/status", uiPlugins: modules });
    const nav = await screen.findByRole("navigation", { name: "Основное меню" });
    await within(nav).findByRole("link", { name: "Дашборд" });
    // title is set on every item, so the names survive the 56px layout where labels are hidden.
    const titles = within(nav)
      .getAllByRole("link")
      .map((a) => a.getAttribute("title"));
    expect(titles).toEqual(["Поиск", "Проекты", "Дашборд", "Обработка", "Настройки"]);
  });

  it("route change moves focus to h1", async () => {
    app({ route: "/status" });
    const status = await screen.findByRole("heading", { level: 1, name: "Обработка" });
    expect(document.activeElement).toBe(status);
    fireEvent.click(screen.getByRole("link", { name: "Поиск" }));
    const search = await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(document.activeElement).toBe(search);
  });

  it("settings stays active for every settings section", async () => {
    app({ route: "/settings/data" });
    await screen.findByRole("heading", { level: 1, name: "Данные и копии" });
    const settings = screen.getByRole("link", { name: "Настройки" });
    expect(settings.className).toContain("bg-selected");
  });

  it("ErrorBoundary keeps nav when page throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const core = createFakeCore({ listPlugins: async () => [plugin("broken", "enabled")] });
    const broken = uiModule("broken", "Сломанная", () => {
      throw new Error("boom");
    });
    app({ core, route: "/p/broken", uiPlugins: [broken] });
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Страница не отрисовалась")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Основное меню" })).toBeTruthy();
  });

  it("sends every route except welcome to the first-run page until onboarded", async () => {
    app({ onboarded: false, route: "/search" });
    expect(await screen.findByRole("heading", { level: 1, name: "Какие проекты запомнить?" })).toBeTruthy();
  });
});

describe("old screen paths", () => {
  it.each([
    ["/model", "Модель", "Модель"],
    ["/mcp", "Подключение агентов", "Подключение агентов"],
    ["/data", "Данные и копии", "Данные и копии"],
    ["/plugins", "Плагины", "Плагины"],
  ])("%s redirects to its settings section", async (route, link, heading) => {
    app({ route, simulator: null, mcp: null });
    const menu = await screen.findByRole("navigation", { name: "Разделы настроек" });
    expect(within(menu).getByRole("link", { name: link }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
  });

  it("an unknown settings section goes to sources", async () => {
    app({ route: "/settings/nope" });
    expect(await screen.findByRole("heading", { level: 1, name: "Источники" })).toBeTruthy();
  });

  it("the app section shows in the browser demo with the sounds row only", async () => {
    app({ route: "/settings/app" });
    const menu = await screen.findByRole("navigation", { name: "Разделы настроек" });
    expect(within(menu).getByRole("link", { name: "Приложение" })).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 1, name: "Приложение" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Звуки интерфейса" })).toBeTruthy();
    expect(screen.queryByText("Фоновая работа")).toBeNull();
  });
});

describe("shell layout", () => {
  it("first run has no menu, no search and no reading surface", async () => {
    app({ onboarded: false, route: "/welcome" });
    await screen.findByRole("heading", { level: 1, name: "Какие проекты запомнить?" });
    expect(screen.queryByRole("navigation", { name: "Основное меню" })).toBeNull();
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(document.querySelector("main")?.className).not.toContain("px-2.5");
  });

  it("plugin pages sit on the reading surface, our screens do not", async () => {
    const core = createFakeCore({ listPlugins: async () => [plugin("dashboard", "enabled")] });
    app({ core, route: "/p/dashboard", uiPlugins: [uiModule("dashboard", "Дашборд", () => <p>dashboard</p>)] });
    await screen.findByText("dashboard");
    expect(document.querySelector("main > div")?.className).toContain("panel-read");
  });

  it("panes pages get the free canvas of our screens, not the reading panel", async () => {
    const core = createFakeCore({ listPlugins: async () => [plugin("dashboard", "enabled")] });
    const panes: PluginModule = {
      manifest: { id: "dashboard" } as PluginManifest,
      uiPage: { navLabel: "Обзор", layout: "panes", Component: ({ heading }) => <div>{heading}<p>dashboard</p></div> },
    };
    app({ core, route: "/p/dashboard", uiPlugins: [panes] });
    await screen.findByText("dashboard");
    expect(document.querySelector("main > div")?.className ?? "").not.toContain("panel-read");
    expect(document.querySelector("main")?.className).toContain("px-2.5");
  });

  it("our screens are laid out directly in main", async () => {
    app({ route: "/search" });
    await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(document.querySelector("main > div")?.className ?? "").not.toContain("panel-read");
  });

  it("plugin notices render under the title bar as an alert", async () => {
    app({ route: "/status", notices: ["Плагин «X»: UI-файл плагина недоступен."] });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Плагин «X»: UI-файл плагина недоступен.");
    const header = screen.getByRole("banner");
    expect(header.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(document.querySelector("main")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("safe mode banner is in the flow right below the title bar", async () => {
    let emit: (s: HostState) => void = () => {};
    const shell = createFakeShell({
      core: {
        onHostState: (cb) => {
          emit = cb;
          return () => {};
        },
      },
    });
    app({ route: "/status", shell });
    await screen.findByRole("heading", { level: 1, name: "Обработка" });
    act(() => emit({ state: "running", safeMode: true }));
    const text = await screen.findByText(ru["host.safeMode.banner"]!);
    const header = screen.getByRole("banner");
    expect(header.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(text.closest(".fixed")).toBeNull();
  });
});
