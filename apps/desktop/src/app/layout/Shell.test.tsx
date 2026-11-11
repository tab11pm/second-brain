import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginDto, PluginManifest, PluginModule } from "@second-brain/plugin-sdk";
import { Routes } from "react-router";
import { appRouteElements } from "../routes";
import { createFakeCore, renderWithApp } from "../testing/fake-core";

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
  it("nav lists core screens and enabled plugin pages", async () => {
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
    const names = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent);
    expect(names).toEqual([
      "Состояние",
      "Поиск",
      "Проекты и источники",
      "Плагины",
      "Модель",
      "MCP",
      "Данные",
      "Дашборд",
    ]);
  });

  it("route change moves focus to h1", async () => {
    app({ route: "/status" });
    const status = await screen.findByRole("heading", { level: 1, name: "Состояние" });
    expect(document.activeElement).toBe(status);
    fireEvent.click(screen.getByRole("link", { name: "Поиск" }));
    const search = await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(document.activeElement).toBe(search);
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
    expect(await screen.findByRole("heading", { level: 1, name: "Первый запуск" })).toBeTruthy();
  });
});
