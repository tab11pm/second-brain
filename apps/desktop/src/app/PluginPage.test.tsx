import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PluginDto, PluginModule } from "@second-brain/plugin-sdk";
import pluginTemplate from "@second-brain/example-plugin-template";
import { Toaster } from "@second-brain/ui";
import { Routes } from "react-router";
import { appRouteElements } from "./routes";
import { createFakeCore, renderWithApp } from "./testing/fake-core";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const dto = (o: Partial<PluginDto> & { id: string }): PluginDto => ({
  name: o.id,
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  capabilities: ["ui-page"],
  state: "enabled",
  error: null,
  builtIn: false,
  description: "",
  author: "",
  license: "MIT",
  navLabel: null,
  ...o,
});

const app = (o: Parameters<typeof renderWithApp>[1] = {}) =>
  renderWithApp(<Routes>{appRouteElements}</Routes>, o);

describe("plugin page", () => {
  it("crashing page is contained, nav usable, plugin can be disabled", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const disablePlugin = vi.fn<(id: string) => Promise<void>>(async () => {});
    const core = createFakeCore({
      listPlugins: async () => [dto({ id: "example.json-sessions", name: "Пример", state: "enabled" })],
      disablePlugin,
    });
    app({ core, route: "/p/example.json-sessions", uiPlugins: [pluginTemplate] });

    fireEvent.click(await screen.findByRole("button", { name: "Уронить страницу (демо)" }));
    expect(await screen.findByText("Страница не отрисовалась")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Основное меню" });
    expect(within(nav).getByRole("link", { name: "Статистика" })).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "Перейти к плагинам" }));
    fireEvent.click(await screen.findByRole("button", { name: "Отключить: Пример" }));
    await waitFor(() => expect(disablePlugin).toHaveBeenCalledWith("example.json-sessions"));
  });

  it("open page of disabled plugin redirects to status", async () => {
    const dashboard: PluginModule = {
      manifest: { id: "dashboard" } as PluginModule["manifest"],
      uiPage: { navLabel: "Обзор", Component: () => <p>dashboard</p> },
    };
    const core = createFakeCore({ listPlugins: async () => [dto({ id: "dashboard", name: "Дашборд", state: "disabled" })] });
    renderWithApp(
      <>
        <Toaster />
        <Routes>{appRouteElements}</Routes>
      </>,
      { core, route: "/p/dashboard", uiPlugins: [dashboard] },
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Состояние" })).toBeTruthy();
    expect(screen.queryByText("dashboard")).toBeNull();
    // Sonner repeats the message in its live region, so the notice is found as "at least one".
    expect(await screen.findAllByText("Страница плагина недоступна: плагин отключён или не установлен.")).not.toHaveLength(0);
  });
});
