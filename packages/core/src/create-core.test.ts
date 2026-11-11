import { definePlugin, type PluginManifest, type PluginModule, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createCore, type CoreDeps } from "./create-core";
import { newJob } from "./import/schedule";
import { createMemoryRepository } from "./memory-repository";
import type { Repository } from "./repository";
import type { AtomRow, CardRow, ChunkRow, MessageRow, ProjectRow, SessionRow, UsageRow } from "./rows";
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

function setup(o: { repo?: Repository; connector?: FakeConnector; provider?: FakeProvider } = {}) {
  const repo = o.repo ?? createMemoryRepository();
  const connector = o.connector ?? createFakeConnector();
  const provider = o.provider ?? createFakeProvider();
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

function message(id: string, sessionId: string, order: number, text: string, o: Partial<MessageRow> = {}): MessageRow {
  return {
    id,
    sessionId,
    externalMessageId: `ext-${id}`,
    revision: 1,
    current: true,
    role: "user",
    order,
    maskedText: text,
    hash: "h",
    eventAt: NOW_ISO,
    importedAt: NOW_ISO,
    ...o,
  };
}

function chunk(id: string, sessionId: string, messageIds: string[]): ChunkRow {
  return {
    id,
    sessionId,
    refs: messageIds.map((messageId) => ({ messageId, start: 0, end: 5 })),
    inputHash: "h",
    chunkingVersion: "v1",
    generation: 1,
  };
}

function card(id: string, chunkId: string, title: string): CardRow {
  return {
    id,
    projectId: "p1",
    sessionId: "s1",
    chunkId,
    title,
    summary: "summary",
    keywords: [],
    searchQuestions: [],
    revision: 1,
    status: "ready",
    schemaVersion: 1,
    processorVersion: "1.0.0",
    promptVersion: "card-v1",
    modelId: "demo-model",
    inputHash: "h",
    createdAt: NOW_ISO,
  };
}

function atom(id: string, cardId: string, o: Partial<AtomRow> = {}): AtomRow {
  return { id, cardId, type: "decision", text: id, evidenceRefs: ["m1"], supersedesAtomId: null, confirmationStatus: null, ...o };
}

function usage(id: string, inputTokens: number, outputTokens: number, cost: UsageRow["cost"]): UsageRow {
  return { id, jobId: "j", providerId: "llm.fake", model: "demo-model", inputTokens, outputTokens, cost, priceSource: null, at: NOW_ISO };
}

// Answers every card request with one card that cites all message ids found in the prompt (AI-02).
function citingProvider(title: string): FakeProvider {
  const provider: FakeProvider = {
    calls: 0,
    async testConnection() {},
    async generate(_ctx, _cfg, req) {
      provider.calls += 1;
      const refs = [...req.user.matchAll(/\[m:([^\]]+)\]/g)].map((m) => m[1]!);
      const output = {
        cards: [{ title, summary: "Summary", keywords: ["demo"], searchQuestions: [], atoms: [{ type: "decision", text: "Use the zebrafish tank", refs }] }],
      };
      return { output, usage: { inputTokens: 100, outputTokens: 50 } };
    },
  };
  return provider;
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

  test("rebuild keeps old card until new one is published", async () => {
    const { repo, deps } = setup({ provider: citingProvider("New title") });
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY });
    await repo.write(async (tx) => {
      await tx.put("projects", { ...project("p1", "/work/a", "src1"), selected: true });
      await tx.put("sessions", session("s1", "p1"));
      await tx.put("messages", message("m1", "s1", 0, "zebrafish notes"));
      await tx.put("chunks", chunk("c1", "s1", ["m1"]));
      await tx.put("cards", card("k1", "c1", "Old title"));
    });
    await core.rebuildCards({ projectId: "p1" });
    expect((await repo.dump()).jobs).toEqual([
      expect.objectContaining({
        type: "card",
        state: "queued",
        deduplicationKey: `card:c1:rebuild:${NOW_ISO}`,
        projectId: "p1",
        payload: { chunkId: "c1", sessionId: "s1" },
      }),
    ]);
    expect((await repo.dump()).cards.map((c) => c.title)).toEqual(["Old title"]);
    await core.tick();
    expect((await repo.dump()).cards.map((c) => c.title)).toEqual(["New title"]);
  });

  test("end-to-end on memory repo: sync → import → card → search finds card", async () => {
    const connector = createFakeConnector({
      sessions: [{ externalId: "e1", projectPath: "/work/a", title: "Demo", lastActivityAt: NOW_ISO, sizeBytes: 10, locator: "loc1" }],
      data: {
        loc1: {
          messages: [
            { externalId: "m1", role: "user", order: 0, text: "We picked the zebrafish tank for the lab", eventAt: NOW_ISO },
            { externalId: "m2", role: "assistant", order: 1, text: "Agreed, the tank is ready", eventAt: NOW_ISO },
          ],
        },
      },
    });
    const provider = citingProvider("Zebrafish tank decision");
    const { repo, deps } = setup({ connector, provider });
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY });
    await core.runSync();
    const [project] = await core.listProjects();
    if (!project) throw new Error("sync created no project");
    await core.updateProjectSelection(project.id, { selected: true, importFrom: null, exclusions: [] });
    await core.runSync();
    const unfinished = () => core.listJobs({ state: ["queued", "running", "retry_wait"] });
    for (let i = 0; i < 10 && (await unfinished()).length > 0; i++) await core.tick();
    expect(await unfinished()).toHaveLength(0);
    expect(provider.calls).toBe(1);

    const page = await core.search({ text: "zebrafish" });
    const hit = page.items.find((item) => item.kind === "card");
    expect(hit).toMatchObject({ kind: "card", aiGenerated: true, title: "Zebrafish tank decision" });
    if (!hit) throw new Error("search found no card");
    const record = await core.getRecord(hit.id);
    if (record.kind !== "card") throw new Error("expected a card record");
    const stored = (await repo.dump()).messages.find((m) => m.maskedText.includes("zebrafish"));
    if (!stored) throw new Error("message was not imported");
    expect(record.atoms[0]?.evidence).toContainEqual(expect.objectContaining({ messageId: stored.id, sessionId: stored.sessionId }));
  });

  test("record and excerpt of unknown ids are not_found", async () => {
    const { deps } = setup();
    const core = await createCore(deps);
    await expect(core.getRecord("nope")).rejects.toMatchObject({ code: "not_found" });
    await expect(core.getSourceExcerpt("nope")).rejects.toMatchObject({ code: "not_found" });
  });

  test("excerpt is a window around the target and keeps a non-current target", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("projects", project("p1", "/work/a", "src1"));
      await tx.put("sessions", session("s1", "p1"));
      for (const [i, id] of ["m0", "m1", "m2", "m3", "m4"].entries()) await tx.put("messages", message(id, "s1", i, `text ${i}`));
      // m2-old is an earlier revision of m2 (same externalMessageId and order); m2 is current.
      await tx.put("messages", message("m2-old", "s1", 2, "text 2 before edit", { current: false, externalMessageId: "ext-m2" }));
    });
    const ids = (messageId: string, o?: { before?: number; after?: number }) =>
      core.getSourceExcerpt(messageId, o).then((ex) => ex.messages.map((m) => [m.id, m.isTarget]));
    expect(await ids("m2-old", { before: 1, after: 1 })).toEqual([
      ["m1", false],
      ["m2-old", true],
      ["m3", false],
    ]);
    expect(await ids("m2")).toEqual([
      ["m0", false],
      ["m1", false],
      ["m2", true],
      ["m3", false],
      ["m4", false],
    ]);
  });

  test("confirmSupersedes confirms only a suggested replacement and announces the card", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    const seen: unknown[] = [];
    core.subscribe((e) => seen.push(e));
    await repo.write(async (tx) => {
      await tx.put("projects", project("p1", "/work/a", "src1"));
      await tx.put("sessions", session("s1", "p1"));
      await tx.put("messages", message("m1", "s1", 0, "steel tanks"));
      await tx.put("chunks", chunk("c1", "s1", ["m1"]));
      await tx.put("cards", card("k1", "c1", "Tanks"));
      await tx.put("atoms", atom("a-old", "k1", { text: "Use glass tanks" }));
      await tx.put("atoms", atom("a-new", "k1", { text: "Use steel tanks", supersedesAtomId: "a-old", confirmationStatus: "suggested" }));
      await tx.put("atoms", atom("a-plain", "k1", { text: "Lab has tanks" }));
    });
    await core.confirmSupersedes("a-new");
    expect((await repo.dump()).atoms.find((a) => a.id === "a-new")?.confirmationStatus).toBe("confirmed");
    expect(seen).toContainEqual({ type: "card.updated", cardId: "k1" });
    await expect(core.confirmSupersedes("a-new")).rejects.toMatchObject({ code: "invalid_state" });
    await expect(core.confirmSupersedes("a-plain")).rejects.toMatchObject({ code: "invalid_state" });
  });

  test("usage sums tokens and shows a cost only when every row has one in the same currency", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    expect(await core.getUsage()).toEqual({ inputTokens: 0, outputTokens: 0, cost: null });
    await repo.write(async (tx) => {
      await tx.put("usage", usage("u1", 100, 10, { amount: 0.5, currency: "USD" }));
      await tx.put("usage", usage("u2", 50, 5, { amount: 0.25, currency: "USD" }));
    });
    expect(await core.getUsage()).toEqual({ inputTokens: 150, outputTokens: 15, cost: { amount: 0.75, currency: "USD" } });
    await repo.write((tx) => tx.put("usage", usage("u3", 1, 1, null)));
    expect(await core.getUsage()).toMatchObject({ inputTokens: 151, cost: null });
  });

  test("estimate counts sessions not yet imported and prices them only with a tariff", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("projects", { ...project("p1", "/work/a", "src1"), selected: true });
      await tx.put("sessions", { ...session("s1", "p1"), sizeBytes: 400, cursor: null });
      await tx.put("sessions", { ...session("s2", "p1"), sizeBytes: 800, cursor: "1" });
    });
    expect(await core.estimateImport()).toEqual({ sessions: 1, messages: 0, approxTokens: 100, approxCost: null });
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY, tariff: { inputPer1M: 3, outputPer1M: 15, currency: "USD" } });
    const priced = await core.estimateImport();
    expect(priced.approxCost?.currency).toBe("USD");
    expect(priced.approxCost?.amount).toBeCloseTo(0.0003, 10);
  });
});
