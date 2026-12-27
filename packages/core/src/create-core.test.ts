import { SbError } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createCore } from "./create-core";
import { newJob } from "./import/schedule";
import { createMemoryRepository } from "./memory-repository";
import type { Repository } from "./repository";
import { createFakeConnector } from "./testing";
import {
  KEY,
  NOW_ISO,
  SETTINGS,
  atom,
  card,
  chunk,
  citingProvider,
  message,
  project,
  session,
  setup,
  usage,
} from "./testing/core-fixtures";

describe("createCore", () => {
  test("running jobs from previous session are requeued on create", async () => {
    const repo = createMemoryRepository();
    await repo.write((tx) =>
      tx.put("jobs", { ...newJob("import", "import:s1", { sessionId: "s1" }, "p1", NOW_ISO), state: "running", attempts: 1, leaseUntil: "2026-11-11T11:00:00.000Z" }),
    );
    await createCore(setup({ repo }).deps);
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued", leaseUntil: null, attempts: 1 });
  });

  test("restore pauses queued work and requires remapping source roots", async () => {
    const connector = createFakeConnector();
    const { repo, deps } = setup({ connector });
    await repo.write((tx) => tx.put("sources", { id: "source", pluginId: "conn.fake", name: "Fake", root: "/old/profile", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: NOW_ISO }));
    const replacement = repo as Repository;
    replacement.swapFrom = async (_path, fixup, afterValidated) => {
      await afterValidated?.();
      await repo.write(fixup);
      return { safetyPath: "/safe.db" };
    };
    const core = await createCore(deps);
    await core.restoreSnapshot("selected.db");
    expect(await repo.read((tx) => tx.get("sources", "source"))).toMatchObject({
      root: "",
      diagnostic: { status: "not_found", message: "После восстановления повторно выберите папку источника." },
    });
    expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: true } });
    await core.runSync();
    expect(connector.discoverCalls).toBe(0);
  });

  test("invalid restore does not cancel or alter queued jobs", async () => {
    const { repo, deps } = setup();
    await repo.write((tx) => tx.put("jobs", newJob("import", "import:still-queued", { sessionId: "s" }, "p1", NOW_ISO)));
    (repo as Repository).swapFrom = async () => { throw new SbError({ code: "backup_invalid", message: "invalid", retryable: false }); };
    const core = await createCore(deps);
    await expect(core.restoreSnapshot("invalid.db")).rejects.toMatchObject({ code: "backup_invalid" });
    expect((await repo.dump()).jobs[0]).toMatchObject({ state: "queued" });
  });

  test("restore waits for discovery already reading the old source before replacing data", async () => {
    const connector = createFakeConnector({ sessions: [{ externalId: "stale", projectPath: "/old/profile/project", title: "Stale", lastActivityAt: NOW_ISO, sizeBytes: 10, locator: "stale" }] });
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    connector.discover = async () => {
      connector.discoverCalls += 1;
      started();
      await gate;
      return structuredClone(connector.sessions);
    };
    const { repo, deps } = setup({ connector });
    await repo.write((tx) => tx.put("sources", { id: "source", pluginId: "conn.fake", name: "Fake", root: "/old/profile", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: null }));
    (repo as Repository).swapFrom = async (_path, fixup, afterValidated) => {
      await afterValidated?.();
      await repo.write(async (tx) => {
        for (const project of await tx.all("projects")) await tx.delete("projects", project.id);
        for (const session of await tx.all("sessions")) await tx.delete("sessions", session.id);
        await fixup(tx);
      });
      return { safetyPath: "/safe.db" };
    };
    const core = await createCore(deps);
    const sync = core.runSync();
    await entered;
    const restore = core.restoreSnapshot("selected.db");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await core.runSync()).toBeUndefined();
    expect(connector.discoverCalls).toBe(1);
    release();
    await sync;
    await restore;
    expect(await repo.read((tx) => tx.all("sessions"))).toEqual([]);
    expect(await repo.read((tx) => tx.all("projects"))).toEqual([]);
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

  test("getProviderSettings returns keyStorage from deps", async () => {
    const { deps } = setup();
    const system = await createCore({ ...deps, secrets: { ...deps.secrets, storage: "system" } });
    expect(await system.getProviderSettings()).toMatchObject({ keyStorage: "system" });
    const memory = await createCore({ ...deps, secrets: { ...deps.secrets, storage: "memory" } });
    expect(await memory.getProviderSettings()).toMatchObject({ keyStorage: "memory" });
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

  test("a connector that throws in discover records the failure and other sources still sync", async () => {
    const connector = createFakeConnector({
      sessions: [{ externalId: "e1", projectPath: "/work/a", title: "Demo", lastActivityAt: NOW_ISO, sizeBytes: 10, locator: "loc1" }],
    });
    const original = connector.discover;
    connector.discover = async (ctx, root) => {
      if (root === "/bad") throw new SbError({ code: "connector_boom", message: "boom", retryable: false });
      return original(ctx, root);
    };
    const { repo, deps } = setup({ connector });
    await repo.write(async (tx) => {
      await tx.put("sources", { id: "bad", pluginId: "conn.fake", name: "bad", root: "/bad", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: null });
      await tx.put("sources", { id: "good", pluginId: "conn.fake", name: "good", root: "/fake", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: null });
    });
    const core = await createCore(deps);
    await core.runSync();
    const sources = await core.listSources();
    expect(sources.find((s) => s.id === "bad")?.diagnostic).toEqual({
      status: "unknown_format",
      message: "Коннектор завершился с ошибкой: connector_boom",
      expected: "",
    });
    expect(sources.find((s) => s.id === "good")?.sessionCount).toBe(1);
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

  test("status counts imports and cards by state", async () => {
    const { repo, deps } = setup();
    // Created before the jobs exist: a running job is requeued when the core starts.
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("jobs", { ...newJob("import", "import:a", { sessionId: "a" }, "p1", NOW_ISO), state: "succeeded" });
      await tx.put("jobs", newJob("import", "import:b", { sessionId: "b" }, "p1", NOW_ISO));
      await tx.put("jobs", { ...newJob("card", "card:c", { chunkId: "c" }, "p1", NOW_ISO), state: "succeeded" });
      await tx.put("jobs", { ...newJob("card", "card:d", { chunkId: "d" }, "p1", NOW_ISO), state: "running" });
      await tx.put("jobs", newJob("card", "card:e", { chunkId: "e" }, "p1", NOW_ISO));
    });
    const status = await core.getStatus();
    expect(status.jobCountsByType.import).toMatchObject({ succeeded: 1, queued: 1, running: 0 });
    expect(status.jobCountsByType.card).toMatchObject({ succeeded: 1, running: 1, queued: 1 });
    expect(status.jobCountsByType.card.succeeded + status.jobCountsByType.import.succeeded).toBe(status.jobCounts.succeeded);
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
  test("getStatus counts messages and cards without loading them", async () => {
    const { repo } = setup();
    await repo.write(async (tx) => {
      await tx.put("messages", message("m1", "s1", 0, "text"));
      await tx.put("messages", message("m2", "s1", 1, "text"));
    });
    const loaded: string[] = [];
    const counting: Repository = {
      ...repo,
      read: (fn) => repo.read((tx) => fn({ get: tx.get, count: tx.count, all: (store, where) => { loaded.push(store); return tx.all(store, where); } })),
    };
    const core = await createCore(setup({ repo: counting }).deps);
    loaded.length = 0;
    expect((await core.getStatus()).counts.messages).toBe(2);
    expect(loaded).not.toContain("messages");
    expect(loaded).not.toContain("cards");
  });
});
