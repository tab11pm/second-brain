import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { McpResult, McpToolName } from "@second-brain/core";
import { SbError } from "@second-brain/plugin-sdk";
import { detailsCard, detailValue } from "../../testing/details-card";
import { renderWithApp } from "../../testing/fake-core";
import { Mcp } from "./Mcp";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const TOOLS: McpToolName[] = ["search", "get_record", "get_source_excerpt", "list_projects", "get_project", "get_status"];
const RESULT: McpResult = { schemaVersion: 1, items: [], cursor: null, hasMore: false, provenance: [] };

function renderMcp(call: (name: McpToolName, args: Record<string, unknown>, appClosed: boolean) => Promise<McpResult>) {
  return renderWithApp(<Mcp />, { route: "/mcp", mcp: { tools: TOOLS, config: "{}", call } });
}

describe("mcp screen", () => {
  it("six tools listed", async () => {
    renderMcp(vi.fn(async () => RESULT));
    fireEvent.pointerDown(screen.getByRole("combobox", { name: "Инструмент" }), {
      button: 0,
      ctrlKey: false,
      pointerType: "mouse",
    });
    expect(await screen.findAllByRole("option")).toHaveLength(6);
  });

  it("search response shows schemaVersion and hasMore", async () => {
    const call = vi.fn(async () => RESULT);
    renderMcp(call);
    fireEvent.change(screen.getByLabelText("Текст запроса"), { target: { value: "демо" } });
    fireEvent.click(screen.getByRole("button", { name: "Выполнить (Демо)" }));
    expect(await screen.findByText(/"schemaVersion": 1/)).toBeTruthy();
    expect(screen.getByText(/"hasMore": false/)).toBeTruthy();
    expect(call).toHaveBeenCalledWith("search", { query: "демо" }, false);
  });

  it("without an MCP boot shows the later note and no sandbox", () => {
    renderWithApp(<Mcp />, { route: "/mcp", mcp: null });
    expect(screen.getByText("Подключение MCP-клиентов появится в следующей версии.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Выполнить (Демо)" })).toBeNull();
  });

  it("closed app shows core_unavailable message", async () => {
    const call = vi.fn(async () => {
      throw new SbError({ code: "core_unavailable", message: "Second Brain не запущен.", retryable: false });
    });
    renderMcp(call);
    fireEvent.click(screen.getByRole("switch", { name: "Приложение закрыто (Демо)" }));
    expect(screen.getByText("Приложение закрыто — bridge сообщает, что нужно запустить Second Brain")).toBeTruthy();
    const status = await detailsCard("Статус (демо)");
    expect(detailValue(status, "MCP host")).toBe("остановлен — приложение закрыто (демо)");
    fireEvent.click(screen.getByRole("button", { name: "Выполнить (Демо)" }));
    expect(await screen.findByText("Ядро демо недоступно в этой вкладке.")).toBeTruthy();
    expect(screen.getByText("core_unavailable")).toBeTruthy();
    expect(call).toHaveBeenCalledWith("search", {}, true);
  });

  it("the note says the app changes nothing itself and claims no client versions", () => {
    renderMcp(vi.fn(async () => RESULT));
    expect(
      screen.getByText("Приложение не меняет настройки агента само. Скопируйте этот блок и вставьте его в конфигурацию MCP вашего агента."),
    ).toBeTruthy();
    expect(screen.queryByText(/Stage 2|не проверены|проверка запланирована/)).toBeNull();
  });

  it("copy writes the config and says so", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderMcp(vi.fn(async () => RESULT));
    fireEvent.click(screen.getByRole("button", { name: "Скопировать" }));
    expect(await screen.findByText("Скопировано")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("{}");
  });

  it("a refused copy selects the config text, so Ctrl+C works at once, and says so", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(new Error("denied"))) },
      configurable: true,
    });
    renderMcp(vi.fn(async () => RESULT));
    fireEvent.click(screen.getByRole("button", { name: "Скопировать" }));
    expect(await screen.findByText("Не удалось скопировать — текст выделен: нажмите Ctrl+C")).toBeTruthy();
    expect(window.getSelection()?.toString()).toBe("{}");
  });
});
