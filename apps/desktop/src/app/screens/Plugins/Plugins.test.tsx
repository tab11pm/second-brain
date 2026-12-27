import type { ReactNode } from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  InstallCandidateDto,
  PluginDto,
  PluginManifest,
  PluginModule,
} from "@second-brain/plugin-sdk";
import { Routes } from "react-router";
import { HOST_API_VERSION } from "@second-brain/plugin-sdk";
import { appRouteElements } from "../../routes";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Plugins } from "./Plugins";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const TRUST = "Плагин — доверенный код без изоляции. Разрешения в manifest — декларация, а не техническая защита.";

const dto = (o: Partial<PluginDto> & { id: string }): PluginDto => ({
  name: o.id,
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
  ...o,
});

const candidate = (o: {
  id: string;
  name: string;
  range?: string;
  compatibility?: InstallCandidateDto["compatibility"];
}): InstallCandidateDto => {
  const manifest: PluginManifest = {
    id: o.id,
    name: o.name,
    version: "0.1.0",
    apiVersionRange: o.range ?? "^1.0.0",
    description: "Описание",
    author: "Second Brain (пример)",
    license: "MIT",
    capabilities: ["connector", "ui-page"],
    entries: {},
  };
  return { id: o.id, manifest, compatibility: o.compatibility ?? { ok: true }, installed: false };
};

const uiModule = (id: string, navLabel: string, Component: () => ReactNode): PluginModule => ({
  manifest: { id } as PluginManifest,
  uiPage: { navLabel, Component },
});

const openInstallFromFolder = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Установить из папки (Демо)" }));
};

describe("plugins screen", () => {
  it("incompatible candidate shows reason and stays inactive", async () => {
    const installPlugin = vi.fn(async (id: string) => dto({ id }));
    const core = createFakeCore({
      listPlugins: async () => [
        dto({ id: "example.incompatible", name: "Пример: несовместимый", state: "error", apiVersionRange: "^2.0.0",
          error: { code: "incompatible_api", message: "x", retryable: false } }),
      ],
      listInstallCandidates: async () => [
        candidate({
          id: "example.incompatible",
          name: "Пример: несовместимый",
          range: "^2.0.0",
          compatibility: { ok: false, reason: "unsupported_major" },
        }),
      ],
      installPlugin,
    });
    renderWithApp(<Plugins />, { core });

    // The installed-but-incompatible row offers removal only: no enable or retry (J-05).
    const row = (await screen.findByRole("heading", { level: 2, name: "Пример: несовместимый" })).closest("li")!;
    expect(within(row).getByText("Состояние: Ошибка")).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /Включить|Повторить запуск/ })).toBeNull();

    await openInstallFromFolder();
    fireEvent.click(await screen.findByRole("button", { name: "Пример: несовместимый" }));
    expect(await screen.findByText(/Несовместим: плагин требует API \^2\.0\.0/)).toBeTruthy();
    expect(screen.getByText(`хост поддерживает API ${HOST_API_VERSION}`, { exact: false })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Установить" }) as HTMLButtonElement).disabled).toBe(true);
    expect(installPlugin).not.toHaveBeenCalled();
  });

  it("install shows trust warning before confirm", async () => {
    const installPlugin = vi.fn(async (id: string) => dto({ id }));
    const core = createFakeCore({
      listInstallCandidates: async () => [candidate({ id: "example.json-sessions", name: "Пример: JSON-сессии" })],
      installPlugin,
    });
    renderWithApp(<Plugins />, { core });
    await openInstallFromFolder();
    fireEvent.click(await screen.findByRole("button", { name: "Пример: JSON-сессии" }));

    // The same sentence is also the page lead, so the check stays inside the dialog.
    const warning = within(await screen.findByRole("dialog")).getByText(TRUST);
    const confirm = screen.getByRole("button", { name: "Установить" });
    expect(warning.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(installPlugin).not.toHaveBeenCalled();

    fireEvent.click(confirm);
    await waitFor(() => expect(installPlugin).toHaveBeenCalledWith("example.json-sessions"));
  });

  it("native folder install inspects first and installs only after explicit trust", async () => {
    const inspectionId = "safe-one-time-token";
    const inspectPluginFolder = vi.fn(async () => ({
      ok: true as const,
      inspectionId,
      manifest: { id: "sample.connector", name: "Sample connector", version: "1.0.0", description: "Fixture sessions" },
      compatibility: "compatible" as const,
      issues: [],
    }));
    const installPlugin = vi.fn(async () => ({ ok: true as const, result: { id: "sample.connector", name: "Sample connector", version: "1.0.0" } }));
    const shell = { core: { call: async () => ({ ok: true as const, value: null }), onEvent: () => () => {}, onHostState: () => () => {}, restartHost: async () => {} }, shell: { getCloseAction: async () => null, setCloseAction: async () => {}, inspectPluginFolder, installPlugin } };
    renderWithApp(<Plugins />, { simulator: null, shell: shell as never });
    fireEvent.click(await screen.findByRole("button", { name: "Установить из папки" }));
    fireEvent.click(await screen.findByRole("button", { name: "Выбрать папку плагина" }));
    await screen.findByRole("heading", { name: "Sample connector" });
    expect(installPlugin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Установить и доверять" }));
    await waitFor(() => expect(installPlugin).toHaveBeenCalledWith(inspectionId));
  });

  it("disabling dashboard removes nav item, search still works", async () => {
    let state: PluginDto["state"] = "enabled";
    const core = createFakeCore({
      listPlugins: async () => [dto({ id: "dashboard", name: "Дашборд", state })],
      disablePlugin: async () => {
        state = "disabled";
      },
      search: async () => ({
        items: [
          {
            id: "c1",
            kind: "card",
            title: "Решили перейти на FTS5",
            snippet: "Выбрали FTS5",
            highlights: [],
            sourceId: "s1",
            projectId: "p1",
            eventAt: null,
            aiGenerated: true,
            superseded: false,
          },
        ],
        total: 1,
        cursor: null,
        hasMore: false,
      }),
    });
    const dashboard = uiModule("dashboard", "Обзор", () => <p>dashboard</p>);
    renderWithApp(<Routes>{appRouteElements}</Routes>, { core, route: "/plugins", uiPlugins: [dashboard] });

    const nav = await screen.findByRole("navigation", { name: "Основное меню" });
    await within(nav).findByRole("link", { name: "Обзор" });
    fireEvent.click(await screen.findByRole("button", { name: "Отключить: Дашборд" }));

    await waitFor(() => expect(within(nav).queryByRole("link", { name: "Обзор" })).toBeNull());
    fireEvent.click(within(nav).getByRole("link", { name: "Поиск" }));
    fireEvent.change(await screen.findByRole("searchbox", { name: "Запрос" }), { target: { value: "FTS5" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти" }));
    expect(await screen.findByText("Решили перейти на FTS5")).toBeTruthy();
  });

  it("missing plugin can be removed", async () => {
    const removePlugin = vi.fn<(id: string, o: { deleteData: boolean }) => Promise<void>>(async () => {});
    const core = createFakeCore({
      listPlugins: async () => [dto({ id: "example.gone", name: "Пропавший", state: "missing" })],
      removePlugin,
    });
    renderWithApp(<Plugins />, { core });
    fireEvent.click(await screen.findByRole("button", { name: "Удалить: Пропавший" }));
    fireEvent.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(removePlugin).toHaveBeenCalledWith("example.gone", { deleteData: false }));
  });

  it("remove asks about plugin data separately, unchecked by default", async () => {
    const removePlugin = vi.fn<(id: string, o: { deleteData: boolean }) => Promise<void>>(async () => {});
    const core = createFakeCore({
      listPlugins: async () => [dto({ id: "example.json-sessions", name: "Пример: JSON-сессии" })],
      removePlugin,
    });
    renderWithApp(<Plugins />, { core });
    fireEvent.click(await screen.findByRole("button", { name: "Удалить: Пример: JSON-сессии" }));
    const checkbox = await screen.findByRole("checkbox", { name: "Также удалить знания, полученные этим плагином" });
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Удалить" }));
    await waitFor(() =>
      expect(removePlugin).toHaveBeenCalledWith("example.json-sessions", { deleteData: false }),
    );
  });
});
