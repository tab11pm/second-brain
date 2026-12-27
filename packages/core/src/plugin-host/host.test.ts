import { definePlugin, SbError, type CoreEvent, type PluginManifest, type PluginModule, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { describe, expect, test, vi } from "vitest";
import { newJob } from "../import/schedule";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { CardRow } from "../rows";
import { createEventBus } from "./events";
import { createPluginHost, type PluginHostDeps } from "./host";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const fs: ReadonlyFs = { list: async () => [], stat: async () => null, readText: async () => "" };

function manifest(id: string, apiVersionRange = "^1.0.0"): PluginManifest {
  return {
    id,
    name: `Plugin ${id}`,
    version: "1.0.0",
    apiVersionRange,
    description: "",
    author: "demo",
    license: "MIT",
    capabilities: ["connector"],
    entries: {},
  };
}

function plugin(id: string, over: Partial<PluginModule> & { range?: string } = {}): PluginModule {
  const { range, ...rest } = over;
  return definePlugin({ manifest: manifest(id, range), ...rest });
}

function setup(over: Partial<PluginHostDeps> = {}) {
  const repo = createMemoryRepository();
  const events = createEventBus();
  const host = createPluginHost({
    repo,
    fs,
    fetch,
    now: () => NOW,
    bundled: [],
    installCandidates: [],
    events,
    ...over,
  });
  return { repo, events, host };
}

function card(id: string, sessionId: string): CardRow {
  return {
    id,
    projectId: "p-1",
    sessionId,
    chunkId: "c-1",
    title: "T",
    summary: "S",
    keywords: [],
    searchQuestions: [],
    revision: 1,
    status: "ready",
    schemaVersion: 1,
    processorVersion: "1",
    promptVersion: "1",
    modelId: "m",
    inputHash: "h",
    createdAt: NOW_ISO,
  };
}

// One source "src-1" of plugin "alpha" with a session, chunk, message, card, atom and card job.
async function seedKnowledge(repo: Repository): Promise<void> {
  await repo.write(async (tx) => {
    await tx.put("sources", {
      id: "src-1",
      pluginId: "alpha",
      name: "Source",
      root: "/root",
      parserVersion: "1",
      diagnostic: null,
      lastSuccessAt: null,
    });
    await tx.put("sessions", {
      id: "s-1",
      sourceId: "src-1",
      projectId: "p-1",
      externalId: "e-1",
      locator: "loc",
      title: null,
      cursor: null,
      lastActivityAt: null,
      missingAt: null,
      issue: null,
      processedThroughOrder: 0,
      sizeBytes: 0,
    });
    await tx.put("messages", {
      id: "m-1",
      sessionId: "s-1",
      externalMessageId: "x",
      revision: 1,
      current: true,
      role: "user",
      order: 0,
      maskedText: "text",
      hash: "h",
      eventAt: null,
      importedAt: NOW_ISO,
    });
    await tx.put("chunks", { id: "c-1", sessionId: "s-1", refs: [], inputHash: "h", chunkingVersion: "1", generation: 1 });
    await tx.put("cards", card("k-1", "s-1"));
    await tx.put("atoms", {
      id: "a-1",
      cardId: "k-1",
      type: "fact",
      text: "fact",
      evidenceRefs: [],
      supersedesAtomId: null,
      confirmationStatus: null,
    });
    await tx.put("jobs", newJob("card", "card:c-1", { chunkId: "c-1", sessionId: "s-1" }, "p-1", NOW_ISO));
    await tx.put("pluginData", { id: "alpha:k", pluginId: "alpha", key: "k", schemaVersion: 1, value: 1 });
  });
}

describe("plugin host", () => {
  test("incompatible plugin is stored as error and not activated", async () => {
    const activate = vi.fn();
    const { host } = setup({ installCandidates: [plugin("future", { range: "^2.0.0", activate })] });
    await host.init();
    const dto = await host.install("future");
    expect(dto).toMatchObject({ id: "future", state: "error" });
    expect(dto.error).toMatchObject({ code: "incompatible_api", retryable: false });
    expect(activate).not.toHaveBeenCalled();
    expect(await host.list()).toMatchObject([{ id: "future", state: "error" }]);
    await expect(host.enable("future")).rejects.toMatchObject({ code: "incompatible_api" });
    // Disabling must not turn the blocked row into a state that enable() accepts.
    await host.disable("future");
    expect(await host.list()).toMatchObject([{ id: "future", state: "error", error: { code: "incompatible_api" } }]);
    await expect(host.enable("future")).rejects.toMatchObject({ code: "incompatible_api" });
    expect(activate).not.toHaveBeenCalled();
  });

  test("activate exception moves plugin to error, others stay enabled", async () => {
    const { host } = setup({
      installCandidates: [
        plugin("boom", {
          activate: () => {
            throw new Error("secret detail");
          },
        }),
        plugin("alpha"),
      ],
    });
    await host.init();
    await host.install("boom");
    await host.install("alpha");
    const byId = Object.fromEntries((await host.list()).map((p) => [p.id, p]));
    expect(byId.boom?.state).toBe("error");
    expect(byId.boom?.error).toEqual({ code: "plugin_activate_failed", message: "Плагин не запустился", retryable: true });
    expect(byId.alpha?.state).toBe("enabled");
    expect(host.enabled().map((p) => p.id)).toEqual(["alpha"]);
  });

  test("disable calls dispose and emits plugin.stateChanged", async () => {
    const dispose = vi.fn();
    const { host, events } = setup({ installCandidates: [plugin("alpha", { dispose })] });
    await host.init();
    await host.install("alpha");
    const seen: CoreEvent[] = [];
    events.subscribe((e) => seen.push(e));
    await host.disable("alpha");
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(seen).toContainEqual({ type: "plugin.stateChanged", pluginId: "alpha" });
    expect(await host.list()).toMatchObject([{ id: "alpha", state: "disabled" }]);
  });

  test("remove without deleteData keeps cards", async () => {
    const { repo, host } = setup({ installCandidates: [plugin("alpha")] });
    await host.init();
    await host.install("alpha");
    await seedKnowledge(repo);
    await host.remove("alpha", { deleteData: false });
    const dump = await repo.dump();
    expect(dump.cards.map((c) => c.id)).toEqual(["k-1"]);
    expect(dump.sources).toHaveLength(1);
    expect(dump.plugins).toEqual([]);
    expect(dump.pluginData).toHaveLength(1);
  });

  test("remove with deleteData removes the plugin's sources and everything under them", async () => {
    const { repo, host } = setup({ installCandidates: [plugin("alpha")] });
    await host.init();
    await host.install("alpha");
    await seedKnowledge(repo);
    await host.remove("alpha", { deleteData: true });
    const dump = await repo.dump();
    for (const store of ["plugins", "pluginData", "sources", "sessions", "messages", "chunks", "cards", "atoms", "jobs"] as const) {
      expect(dump[store], store).toEqual([]);
    }
  });

  test("plugin storage rejects >64KB value", async () => {
    const { host } = setup({ installCandidates: [plugin("alpha")] });
    await host.init();
    await host.install("alpha");
    const storage = host.context("alpha").storage;
    // JSON.stringify of a string adds two quote characters.
    await storage.set("edge", "x".repeat(65_534), 1);
    expect(await storage.get("edge")).toBe("x".repeat(65_534));
    await expect(storage.set("big", "x".repeat(65_535), 1)).rejects.toMatchObject({
      code: "storage_limit_exceeded",
      retryable: false,
    });
    await expect(storage.set("big", "x".repeat(65_535), 1)).rejects.toBeInstanceOf(SbError);
  });

  test("duplicate install is rejected with duplicate_plugin", async () => {
    const { host } = setup({ installCandidates: [plugin("alpha")] });
    await host.init();
    await host.install("alpha");
    await expect(host.install("alpha")).rejects.toMatchObject({ code: "duplicate_plugin" });
  });

  test("bundled plugins are installed enabled on first run and not reinstalled after removal", async () => {
    const { host } = setup({ bundled: [plugin("core-x")] });
    await host.init();
    expect(await host.list()).toMatchObject([{ id: "core-x", state: "enabled", builtIn: true }]);
    await host.remove("core-x", { deleteData: false });
    await host.init();
    expect(await host.list()).toEqual([]);
  });

  test("new bundled plugins are added to existing profiles once without re-enabling disabled plugins", async () => {
    const repo = createMemoryRepository();
    const first = createPluginHost({ repo, fs, fetch, now: () => NOW, bundled: [plugin("old")], installCandidates: [], events: createEventBus() });
    await first.init();
    await first.disable("old");
    const upgraded = createPluginHost({ repo, fs, fetch, now: () => NOW, bundled: [plugin("old"), plugin("new")], installCandidates: [], events: createEventBus() });
    await upgraded.init();
    const upgradedRows = await upgraded.list();
    expect(upgradedRows.find((row) => row.id === "old")).toMatchObject({ state: "disabled" });
    expect(upgradedRows.find((row) => row.id === "new")).toMatchObject({ state: "enabled", builtIn: true });
    await upgraded.remove("new", { deleteData: false });
    const restarted = createPluginHost({ repo, fs, fetch, now: () => NOW, bundled: [plugin("old"), plugin("new")], installCandidates: [], events: createEventBus() });
    await restarted.init();
    expect((await restarted.list()).map((row) => row.id)).toEqual(["old"]);
  });

  test("later runs re-activate enabled plugins and mark unknown modules missing", async () => {
    const repo = createMemoryRepository();
    const first = createPluginHost({
      repo, fs, fetch, now: () => NOW, bundled: [], installCandidates: [plugin("alpha")], events: createEventBus(),
    });
    await first.init();
    await first.install("alpha");
    await repo.write((tx) =>
      tx.put("plugins", {
        id: "gone",
        manifest: manifest("gone"),
        state: "enabled",
        error: null,
        builtIn: false,
        installedAt: NOW_ISO,
      }),
    );
    const activate = vi.fn();
    const second = createPluginHost({
      repo, fs, fetch, now: () => NOW, bundled: [], installCandidates: [plugin("alpha", { activate })], events: createEventBus(),
    });
    await second.init();
    expect(activate).toHaveBeenCalledTimes(1);
    expect(second.enabled().map((p) => p.id)).toEqual(["alpha"]);
    const byId = Object.fromEntries((await second.list()).map((p) => [p.id, p.state]));
    expect(byId).toEqual({ alpha: "enabled", gone: "missing" });
  });

  test("safe mode leaves external plugin rows untouched while skipping their code", async () => {
    const repo = createMemoryRepository();
    const first = createPluginHost({ repo, fs, fetch, now: () => NOW, bundled: [], installCandidates: [plugin("external")], events: createEventBus() });
    await first.init();
    await first.install("external");
    const safe = createPluginHost({ repo, fs, fetch, now: () => NOW, bundled: [], installCandidates: [], safeMode: true, events: createEventBus() });
    await safe.init();
    expect(await safe.list()).toMatchObject([{ id: "external", state: "enabled", builtIn: false }]);
    expect(safe.enabled()).toEqual([]);
  });

  test("enabled() lists plugins in install order", async () => {
    const { host } = setup({ installCandidates: [plugin("beta"), plugin("alpha")] });
    await host.init();
    await host.install("beta");
    await host.install("alpha");
    expect(host.enabled().map((p) => p.id)).toEqual(["beta", "alpha"]);
  });

  test("external replacement rolls back activation and preserves plugin metadata", async () => {
    const oldActivate = vi.fn();
    const oldDispose = vi.fn();
    const old = plugin("alpha", { activate: oldActivate, dispose: oldDispose });
    const { repo, host } = setup({ installCandidates: [old] });
    await host.init();
    await host.install("alpha");
    const before = (await repo.read((tx) => tx.get("plugins", "alpha")))!;
    const rollback = vi.fn(async () => {});
    const next = plugin("alpha", { activate: vi.fn(async () => { throw new Error("broken update"); }) });
    await expect(host.replace("alpha", next, rollback)).rejects.toMatchObject({ code: "plugin_replace_failed" });
    const after = (await repo.read((tx) => tx.get("plugins", "alpha")))!;
    expect(rollback).toHaveBeenCalledOnce();
    expect(oldActivate).toHaveBeenCalledTimes(2);
    expect(after).toEqual(before);
    expect(host.enabled()[0]?.module).toBe(old);
  });

  test("does not claim rollback succeeded when the previous plugin cannot reactivate", async () => {
    const oldActivate = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("old backend unavailable"));
    const old = plugin("alpha", { activate: oldActivate });
    const { host } = setup({ installCandidates: [old] });
    await host.init();
    await host.install("alpha");
    await expect(host.replace("alpha", plugin("alpha", { activate: vi.fn(async () => { throw new Error("broken update"); }) }), async () => {}))
      .rejects.toMatchObject({ code: "plugin_restore_failed" });
    expect(host.enabled()).toHaveLength(0);
    expect((await host.list()).find((item) => item.id === "alpha")?.error?.code).toBe("plugin_restore_failed");
  });

  test("event bus swallows listener exceptions and still notifies the others", () => {
    const events = createEventBus();
    const later = vi.fn();
    events.subscribe(() => {
      throw new Error("listener failed");
    });
    events.subscribe(later);
    const event: CoreEvent = { type: "record.changed", recordId: "r-1" };
    expect(() => events.emit(event)).not.toThrow();
    expect(later).toHaveBeenCalledWith(event);
  });
});
