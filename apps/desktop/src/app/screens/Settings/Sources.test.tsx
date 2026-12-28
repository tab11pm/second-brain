import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreClient, SourceDto, TombstoneDto } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Sources } from "./Sources";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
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

const tombstone = (o: Partial<TombstoneDto> = {}): TombstoneDto => ({
  id: "t1",
  scope: "session",
  sourceId: "src",
  externalId: "ext-9",
  reason: "user",
  createdAt: "2026-11-10T10:00:00.000Z",
  ...o,
});

const renderSources = (o: Partial<CoreClient>) =>
  renderWithApp(<Sources />, { core: createFakeCore(o), route: "/settings/sources" });

describe("settings: sources", () => {
  it("source issue shown per kind", async () => {
    renderSources({
      listSources: async () => [
        source({
          id: "a",
          name: "Источник A",
          diagnostic: { status: "not_found", message: "нет", expected: "~/.claude/projects" },
          issues: [
            { kind: "unknown_format", locator: "a.jsonl", detail: "" },
            { kind: "access_denied", locator: "b.jsonl", detail: "" },
          ],
        }),
        source({
          id: "b",
          name: "Источник B",
          diagnostic: { status: "access_denied", message: "нет доступа", expected: "" },
          issues: [
            { kind: "incomplete_record", locator: "c.jsonl", detail: "" },
            { kind: "truncated", locator: "d.jsonl", detail: "" },
          ],
        }),
        source({
          id: "c",
          name: "Источник C",
          diagnostic: { status: "unknown_format", message: "формат", expected: "" },
        }),
      ],
    });
    expect(await screen.findByText("Источник не найден")).toBeTruthy();
    expect(screen.getByText("Нет доступа к каталогу")).toBeTruthy();
    expect(screen.getByText("Неизвестный формат каталога")).toBeTruthy();
    expect(screen.getByText("Неизвестный формат записи")).toBeTruthy();
    expect(screen.getByText("Нет доступа к файлу")).toBeTruthy();
    expect(screen.getByText("Неполная запись")).toBeTruthy();
    expect(screen.getByText("Файл стал короче — перечитан с начала")).toBeTruthy();
  });

  it("applying a source path sets the root and syncs that source", async () => {
    const calls: string[] = [];
    const setSourceRoot = vi.fn(async () => {
      calls.push("root");
    });
    const runSync = vi.fn(async () => {
      calls.push("sync");
    });
    renderSources({ listSources: async () => [source()], setSourceRoot, runSync });
    fireEvent.change(await screen.findByLabelText("Путь к каталогу"), { target: { value: " /data/claude " } });
    fireEvent.click(screen.getByRole("button", { name: "Применить путь" }));
    await waitFor(() => expect(runSync).toHaveBeenCalledWith({ sourceId: "src" }));
    expect(setSourceRoot).toHaveBeenCalledWith("src", "/data/claude");
    expect(calls).toEqual(["root", "sync"]);
  });

  it("removing an exclusion calls removeTombstone and says the next sync re-imports", async () => {
    const removeTombstone = vi.fn(async () => {});
    renderSources({ listTombstones: async () => [tombstone()], removeTombstone });
    fireEvent.click(await screen.findByRole("button", { name: "Снять исключение" }));
    await waitFor(() => expect(removeTombstone).toHaveBeenCalledWith("t1"));
    expect(screen.getByText(/вернётся при следующей синхронизации/)).toBeTruthy();
  });
});
