import { createCore } from "@second-brain/core";
import { setup } from "@second-brain/core/testing";
import { toSerializedError } from "@second-brain/plugin-sdk";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { describe, expect, test, vi } from "vitest";
import { createCallClient } from "./channel-client";
import { serveCore } from "./channel-server";
import { coreClientSchemas } from "./schemas";
import { CORE_METHODS, type CoreMethod, type Wire } from "./protocol";

const portWire = (port: MessagePort): Wire => ({
  send: (msg) => port.postMessage(msg),
  onMessage: (cb) => port.on("message", cb),
  onClose: (cb) => port.on("close", cb),
});

const SETTINGS_INPUT = {
  baseUrl: "https://llm.example",
  model: "demo-model",
  apiKey: "sk-demo-not-a-real-key-0000",
  timeoutMs: 30_000,
  maxInputChars: 2000,
  tokenLimit: null,
  tariff: null,
};

// Every method, in an order that works on one core: reads, writes, then errors.
const CALLS: [CoreMethod, unknown[]][] = [
  ["getStatus", []],
  ["listSources", []],
  ["setSourceRoot", ["missing", "/work"]],
  ["listProjects", []],
  ["getProject", ["missing"]],
  ["updateProjectSelection", ["missing", { selected: true, importFrom: null, exclusions: [] }]],
  ["mergeProjects", ["missing", "other"]],
  ["estimateImport", []],
  ["runSync", []],
  ["listJobs", [{ state: ["queued"] }]],
  ["pauseQueue", []],
  ["resumeQueue", []],
  ["cancelQueued", []],
  ["cancelRunning", []],
  ["retryFailed", []],
  ["search", [{ text: "тест", limit: 5 }]],
  ["listRecentCards", [{ limit: 5 }]],
  ["listReplacements", []],
  ["getRecord", ["missing"]],
  ["getSourceExcerpt", ["missing", { before: 1, after: 1 }]],
  ["confirmSupersedes", ["missing"]],
  ["rebuildCards", [{ projectId: "missing" }]],
  ["getProviderSettings", []],
  ["saveProviderSettings", [SETTINGS_INPUT]],
  ["testProvider", []],
  ["listModels", [{ pluginId: "missing", baseUrl: "" }]],
  ["getUsage", []],
  ["listPlugins", []],
  ["listInstallCandidates", []],
  ["installPlugin", ["missing"]],
  ["enablePlugin", ["missing"]],
  ["disablePlugin", ["missing"]],
  ["removePlugin", ["missing", { deleteData: false }]],
  ["deleteSession", ["missing", { exclude: false }]],
  ["listTombstones", []],
  ["removeTombstone", ["missing"]],
  ["exportData", ["json"]],
  ["createBackup", []],
  ["restoreBackup", ["not a backup"]],
];

async function outcome(run: () => Promise<unknown>) {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    return { ok: false, error: toSerializedError(e) };
  }
}

describe("channel contract", () => {
  test("every CoreClient method behaves the same through the channel", async () => {
    // Ids are random by design. Each core draws from its own counter, so equal call
    // sequences produce equal ids and the results can be compared exactly.
    const counters = { direct: 0, served: 0 };
    let side: keyof typeof counters = "direct";
    const uuid = vi
      .spyOn(crypto, "randomUUID")
      .mockImplementation(() => `id-${++counters[side]}` as `${string}-${string}-${string}-${string}-${string}`);
    const { port1, port2 } = new MessageChannel();
    try {
      const direct = await createCore(setup().deps);
      side = "served";
      const served = await createCore(setup().deps);
      serveCore(portWire(port1), served, coreClientSchemas, () => {});
      const calls = createCallClient();
      calls.attach(portWire(port2));

      const seen = new Set<CoreMethod>();
      for (const [method, args] of CALLS) {
        seen.add(method);
        side = "direct";
        const expected = await outcome(() =>
          (direct[method] as (...a: unknown[]) => Promise<unknown>).apply(direct, args),
        );
        side = "served";
        expect(await calls.call(method, args), method).toEqual(expected);
      }
      expect([...seen].sort()).toEqual([...CORE_METHODS].sort());
    } finally {
      uuid.mockRestore();
      port1.close();
      port2.close();
    }
  });
});

describe("schemas", () => {
  const valid = { baseUrl: "https://llm.example", model: "m", timeoutMs: 1, maxInputChars: 1, tokenLimit: null, tariff: null };

  test("rejects extra keys and wrong types", () => {
    expect(coreClientSchemas.search.safeParse([{ text: "a" }]).success).toBe(true);
    expect(coreClientSchemas.search.safeParse([{ text: "a", extra: 1 }]).success).toBe(false);
    expect(coreClientSchemas.search.safeParse([{ text: 1 }]).success).toBe(false);

    expect(coreClientSchemas.saveProviderSettings.safeParse([valid]).success).toBe(true);
    expect(coreClientSchemas.saveProviderSettings.safeParse([{ ...valid, extra: 1 }]).success).toBe(false);
    expect(coreClientSchemas.saveProviderSettings.safeParse([{ ...valid, tokenLimit: "1" }]).success).toBe(false);
    expect(coreClientSchemas.saveProviderSettings.safeParse([{ ...valid, pluginId: "llm.local", executablePath: "/usr/bin/codex" }]).success).toBe(true);
    expect(coreClientSchemas.saveProviderSettings.safeParse([{ ...valid, parallelRequests: 5 }]).success).toBe(true);

    const selection = { selected: true, importFrom: null, exclusions: [] };
    expect(coreClientSchemas.updateProjectSelection.safeParse(["p1", selection]).success).toBe(true);
    expect(coreClientSchemas.updateProjectSelection.safeParse(["p1", { ...selection, extra: true }]).success).toBe(false);
    expect(coreClientSchemas.updateProjectSelection.safeParse(["p1", { ...selection, selected: "yes" }]).success).toBe(false);
  });

  test("optional arguments accept both omitted and provided forms", () => {
    expect(coreClientSchemas.runSync.safeParse([]).success).toBe(true);
    expect(coreClientSchemas.runSync.safeParse([{ sourceId: "s1" }]).success).toBe(true);
    expect(coreClientSchemas.listJobs.safeParse([]).success).toBe(true);
    expect(coreClientSchemas.getSourceExcerpt.safeParse(["m1"]).success).toBe(true);
    expect(coreClientSchemas.getStatus.safeParse([1]).success).toBe(false);
  });

  test("listModels takes the unsaved form values and rejects extra keys", () => {
    const ok = (q: unknown) => coreClientSchemas.listModels.safeParse([q]).success;
    expect(ok({ pluginId: "codex-provider", baseUrl: "" })).toBe(true);
    expect(ok({ pluginId: "openai-compatible", baseUrl: "https://llm.example", apiKey: "sk-x", executablePath: "" })).toBe(true);
    expect(ok({ baseUrl: "https://llm.example" })).toBe(false);
    expect(ok({ pluginId: "p", baseUrl: "", extra: 1 })).toBe(false);
  });

  test("listRecentCards validates limit, since, types and cursor", () => {
    const ok = (q: unknown) => coreClientSchemas.listRecentCards.safeParse([q]).success;
    expect(ok({})).toBe(true);
    expect(ok({ limit: 1, since: "2026-09-27T00:00:00.000Z", types: ["decision"], cursor: "abc" })).toBe(true);
    expect(ok({ limit: 0 })).toBe(false);
    expect(ok({ limit: 51 })).toBe(false);
    expect(ok({ limit: 2.5 })).toBe(false);
    expect(ok({ since: "yesterday" })).toBe(false);
    expect(ok({ types: ["note"] })).toBe(false);
    expect(ok({ cursor: "x".repeat(513) })).toBe(false);
    expect(ok({ extra: 1 })).toBe(false);
    expect(coreClientSchemas.listReplacements.safeParse([]).success).toBe(true);
  });
});
