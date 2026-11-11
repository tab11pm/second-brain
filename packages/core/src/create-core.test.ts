import { definePlugin, type PluginManifest, type PluginModule, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createCore, type CoreDeps } from "./create-core";
import { newJob } from "./import/schedule";
import { createMemoryRepository } from "./memory-repository";
import type { Repository } from "./repository";
import type { ProjectRow, SessionRow } from "./rows";
import { createFakeConnector, createFakeProvider, type FakeConnector, type FakeProvider } from "./testing";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const KEY = "sk-DEMO-not-a-real-key-0000";
const SETTINGS = { baseUrl: "https://llm.example", model: "demo-model", timeoutMs: 30_000, maxInputChars: 2000, tokenLimit: null, tariff: null };
const fs: ReadonlyFs = { list: async () => [], stat: async () => null, readText: async () => "" };

function manifest(id: string, capability: PluginManifest["capabilities"][number]): PluginManifest {
  return {
    id,
    name: `Plugin ${id}`,
    version: "1.0.0",
    apiVersionRange: "^1.0.0",
    description: "",
    author: "demo",
    license: "MIT",
    capabilities: [capability],
    entries: {},
  };
}

function setup(o: { repo?: Repository; connector?: FakeConnector } = {}) {
  const repo = o.repo ?? createMemoryRepository();
  const connector = o.connector ?? createFakeConnector();
  const provider: FakeProvider = createFakeProvider();
  let key: string | null = null;
  const bundled: PluginModule[] = [
    definePlugin({ manifest: manifest("conn.fake", "connector"), connector }),
    definePlugin({ manifest: manifest("llm.fake", "llm-provider"), llmProvider: provider }),
  ];
  const deps: CoreDeps = {
    repo,
    fs,
    fetch,
    now: () => NOW,
    platform: "linux",
    bundled,
    installCandidates: [],
    secrets: {
      get: () => key,
      set: (v) => {
        key = v;
      },
    },
  };
  return { repo, connector, provider, deps };
}

function project(id: string, path: string, sourceId: string): ProjectRow {
  return {
    id,
    displayName: path,
    canonicalPath: path,
    mappings: [{ sourceId, projectPath: path }],
    selected: false,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: true,
    createdAt: NOW_ISO,
  };
}

function session(id: string, projectId: string): SessionRow {
  return {
    id,
    sourceId: "src1",
    projectId,
    externalId: `ext-${id}`,
    locator: `loc-${id}`,
    title: null,
    cursor: null,
    lastActivityAt: NOW_ISO,
    missingAt: null,
    issue: null,
    processedThroughOrder: -1,
    sizeBytes: 1,
  };
}

describe("createCore", () => {
  test("running jobs from previous session are requeued on create", async () => {
    const repo = createMemoryRepository();
    await repo.write((tx) =>
      tx.put("jobs", { ...newJob("import", "import:s1", { sessionId: "s1" }, "p1", NOW_ISO), state: "running", attempts: 1, leaseUntil: "2026-11-11T11:00:00.000Z" }),
    );
    await createCore(setup({ repo }).deps);
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued", leaseUntil: null, attempts: 1 });
  });

  test("budget exhausted blocks card jobs", async () => {
    const { repo, deps, provider } = setup();
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY, tokenLimit: 100 });
    await repo.write(async (tx) => {
      await tx.put("usage", { id: "u1", jobId: "j0", providerId: "llm.fake", model: "demo-model", inputTokens: 60, outputTokens: 40, cost: null, priceSource: null, at: NOW_ISO });
      await tx.put("jobs", newJob("card", "card:c1", { chunkId: "c1" }, "p1", NOW_ISO));
    });
    await core.tick();
    expect(provider.calls).toBe(0);
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued", blockedReason: "budget_exhausted" });
  });

  test("merge moves sessions only when called", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("projects", project("p1", "/work/a", "src1"));
      await tx.put("projects", project("p2", "/work/b", "src2"));
      await tx.put("sessions", session("s2", "p2"));
    });
    await core.listProjects();
    expect((await repo.dump()).projects.map((p) => p.id).sort()).toEqual(["p1", "p2"]);
    await core.mergeProjects("p1", "p2");
    const dump = await repo.dump();
    expect(dump.projects.map((p) => p.id)).toEqual(["p1"]);
    expect(dump.projects[0]?.mappings).toHaveLength(2);
    expect(dump.sessions[0]?.projectId).toBe("p1");
  });

  test("api key is never written to repository", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY });
    expect(JSON.stringify(await repo.dump())).not.toContain(KEY);
    expect(await core.getProviderSettings()).toMatchObject({ hasKey: true, configured: true });
  });

  test("selected project imports its sessions on sync", async () => {
    const connector = createFakeConnector({
      sessions: [{ externalId: "e1", projectPath: "/work/a", title: "Demo", lastActivityAt: NOW_ISO, sizeBytes: 10, locator: "loc1" }],
      data: { loc1: { messages: [{ externalId: "m1", role: "user", order: 0, text: "hello", eventAt: NOW_ISO }] } },
    });
    const { repo, deps } = setup({ connector });
    const core = await createCore(deps);
    await core.runSync();
    const [project] = await core.listProjects();
    if (!project) throw new Error("sync created no project");
    expect((await repo.dump()).jobs).toHaveLength(0);
    await core.updateProjectSelection(project.id, { selected: true, importFrom: null, exclusions: [] });
    await core.runSync();
    await core.tick();
    expect(await core.listJobs({ state: ["succeeded"] })).toHaveLength(1);
    expect((await repo.dump()).messages).toHaveLength(1);
    expect((await core.getStatus()).lastImportAt).not.toBeNull();
  });

  test("pause keeps queued jobs until resume", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write((tx) => tx.put("jobs", newJob("import", "import:x", { sessionId: "x" }, "p1", NOW_ISO)));
    await core.pauseQueue();
    await core.tick();
    expect((await core.getStatus()).jobCounts.queued).toBe(1);
    await core.resumeQueue();
    await core.tick();
    expect((await core.getStatus()).jobCounts.succeeded).toBe(1);
  });

  test("cancel queued and retry failed change only their own states", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("jobs", newJob("import", "import:a", { sessionId: "a" }, "p1", NOW_ISO));
      await tx.put("jobs", { ...newJob("import", "import:b", { sessionId: "b" }, "p1", NOW_ISO), state: "failed", attempts: 5, error: { code: "x", message: "x", retryable: true } });
      await tx.put("jobs", { ...newJob("card", "card:c", { chunkId: "c" }, "p1", NOW_ISO), state: "succeeded" });
    });
    await core.cancelQueued();
    await core.retryFailed();
    const states = Object.fromEntries((await repo.dump()).jobs.map((j) => [j.deduplicationKey, j.state]));
    expect(states).toEqual({ "import:a": "cancelled", "import:b": "queued", "card:c": "succeeded" });
  });

  test("status lists the latest failed jobs", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write((tx) =>
      tx.put("jobs", { ...newJob("card", "card:c1", { chunkId: "c1" }, "p1", NOW_ISO), state: "failed", error: { code: "unknown_format", message: "bad", retryable: false } }),
    );
    const status = await core.getStatus();
    expect(status.jobCounts.failed).toBe(1);
    expect(status.lastErrors).toEqual([expect.objectContaining({ code: "unknown_format" })]);
  });

  test("invalid provider settings are rejected before anything is stored", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await expect(core.saveProviderSettings({ ...SETTINGS, timeoutMs: 0 })).rejects.toMatchObject({ code: "invalid_settings" });
    await expect(core.saveProviderSettings({ ...SETTINGS, maxInputChars: 199 })).rejects.toMatchObject({ code: "invalid_settings" });
    expect((await repo.dump()).settings.map((s) => s.id)).not.toContain("provider");
  });

  test("test provider reports an unconfigured provider", async () => {
    const { deps } = setup();
    const core = await createCore(deps);
    expect(await core.testProvider()).toMatchObject({ ok: false, error: { code: "provider_not_configured" } });
  });
});
