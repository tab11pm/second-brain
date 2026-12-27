import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { PluginDto, PluginModule, UiPageProps } from "@second-brain/plugin-sdk";
import pluginTemplate from "@second-brain/example-plugin-template";
import { Toaster } from "@second-brain/ui";
import { Routes, useLocation } from "react-router";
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
    expect(await screen.findByRole("heading", { level: 1, name: "Обработка" })).toBeTruthy();
    expect(screen.queryByText("dashboard")).toBeNull();
    // Sonner repeats the message in its live region, so the notice is found as "at least one".
    expect(await screen.findAllByText("Страница плагина недоступна: плагин отключён или не установлен.")).not.toHaveLength(0);
  });
});

// Shows where the app is, so open() targets can be checked.
function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="loc">{pathname + search}</output>;
}

const dashboardModule = (props: {
  layout?: "page" | "panes";
  targets?: unknown[];
  Body?: (p: UiPageProps) => ReactNode;
}): PluginModule => ({
  manifest: { id: "dashboard" } as PluginModule["manifest"],
  uiPage: {
    navLabel: "Обзор",
    layout: props.layout,
    Component: (p: UiPageProps) =>
      props.Body ? (
        props.Body(p)
      ) : (
        <div>
          {p.heading}
          {(props.targets ?? []).map((t, i) => (
            <button key={i} type="button" onClick={() => p.open(t as never)}>
              открыть {i}
            </button>
          ))}
        </div>
      ),
  },
});

const renderDashboard = (module: PluginModule) => {
  const core = createFakeCore({ listPlugins: async () => [dto({ id: "dashboard", name: "Обзор", state: "enabled" })] });
  renderWithApp(
    <>
      <LocationProbe />
      <Routes>{appRouteElements}</Routes>
    </>,
    { core, route: "/p/dashboard", uiPlugins: [module] },
  );
};

describe("plugin page layout", () => {
  it("page layout: the app draws the h1 and still passes heading", async () => {
    const heading = vi.fn();
    renderDashboard(dashboardModule({ Body: (p) => (heading(p.heading), <p>тело</p>) }));
    expect(await screen.findByText("тело")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Обзор" })).toBeTruthy();
    expect(heading).toHaveBeenCalled();
  });

  it("panes layout: the app draws no h1, the page places the heading it gets", async () => {
    renderDashboard(dashboardModule({ layout: "panes", Body: (p) => <section aria-label="тело">{p.heading}</section> }));
    const h1 = await screen.findByRole("heading", { level: 1, name: "Обзор" });
    expect(h1.closest("section")?.getAttribute("aria-label")).toBe("тело");
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(h1));
  });

  it("open({ record }) goes to search with that record selected", async () => {
    renderDashboard(dashboardModule({ layout: "panes", targets: [{ record: "card-7" }] }));
    fireEvent.click(await screen.findByRole("button", { name: "открыть 0" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe("/search?id=card-7"));
  });

  it.each([
    [{ screen: "search" }, "/search"],
    [{ screen: "projects" }, "/projects"],
    [{ screen: "status" }, "/status"],
    [{ screen: "model" }, "/settings/model"],
  ])("open(%j) goes to %s", async (target, path) => {
    renderDashboard(dashboardModule({ layout: "panes", targets: [target] }));
    fireEvent.click(await screen.findByRole("button", { name: "открыть 0" }));
    await waitFor(() => expect(screen.getByTestId("loc").textContent).toBe(path));
  });

  it.each([null, "search", {}, { screen: "settings" }, { screen: "__proto__" }, { record: "" }, { record: 5 }])(
    "open(%j) with an unknown target does nothing",
    async (target) => {
      renderDashboard(dashboardModule({ layout: "panes", targets: [target] }));
      fireEvent.click(await screen.findByRole("button", { name: "открыть 0" }));
      expect(screen.getByTestId("loc").textContent).toBe("/p/dashboard");
      expect(screen.getByRole("heading", { level: 1, name: "Обзор" })).toBeTruthy();
    },
  );

  it("an error inside a panes page shows the boundary on a readable panel", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderDashboard(
      dashboardModule({
        layout: "panes",
        Body: () => {
          throw new Error("boom");
        },
      }),
    );
    const title = await screen.findByText("Страница не отрисовалась");
    expect(title.closest(".panel-read")).not.toBeNull();
  });
});
