import { describe, expect, test } from "vitest";
import { createCore } from "../create-core";
import { createFakeProvider } from "../testing/fake-provider";
import { newJob } from "../import/schedule";
import { KEY, NOW_ISO, SETTINGS, atom, card, chunk, manifest, message, project, session, setup } from "../testing/core-fixtures";
import { definePlugin } from "@second-brain/plugin-sdk";

const OTHER = definePlugin({ manifest: manifest("llm.other", "llm-provider"), llmProvider: createFakeProvider() });

async function seeded() {
  const { repo, deps } = setup();
  const core = await createCore(deps);
  await repo.write(async (tx) => {
    await tx.put("projects", project("p1", "/work/a", "src1"));
    await tx.put("sessions", session("s1", "p1"));
    await tx.put("messages", message("m1", "s1", 0, "zebrafish notes"));
    await tx.put("chunks", chunk("c1", "s1", ["m1"]));
    await tx.put("cards", card("k1", "c1", "Zebrafish"));
    await tx.put("atoms", atom("a1", "k1", { evidenceRefs: ["m1"] }));
  });
  return { core, repo };
}

describe("createBackup and restoreBackup", () => {
  test("backup has no api key and no plugin code", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, apiKey: KEY });
    const file = await core.createBackup();
    expect(file).toMatchObject({ filename: "second-brain-backup-20261111-100000.json", mime: "application/json" });
    expect(file.content).not.toContain(KEY);
    expect(file.content).not.toContain("activate");
    expect(file.content).not.toContain("Component");
    expect(JSON.parse(file.content)).toMatchObject({
      format: "second-brain-backup",
      schemaVersion: 1,
      createdAt: NOW_ISO,
      app: "demo",
      data: await repo.dump(),
    });
    expect(JSON.parse(file.content).plugins.map((p: { id: string }) => p.id).sort()).toEqual(["conn.fake", "llm.fake"]);
  });

  test("backup → restore into fresh core restores records and links", async () => {
    const { core } = await seeded();
    const backup = await core.createBackup();

    const fresh = setup();
    const freshCore = await createCore(fresh.deps);
    const before = await fresh.repo.dump();
    const { safetyBackup, missingPlugins } = await freshCore.restoreBackup(backup.content);

    expect(missingPlugins).toEqual([]);
    expect(JSON.parse(safetyBackup.content).data).toEqual(before);
    const restored = await fresh.repo.dump();
    expect(restored.cards.map((c) => c.id)).toEqual(["k1"]);
    expect(restored.atoms[0]?.evidenceRefs).toEqual(["m1"]);
    expect(await freshCore.getRecord("k1")).toMatchObject({
      kind: "card",
      title: "Zebrafish",
      atoms: [expect.objectContaining({ evidence: [{ messageId: "m1", sessionId: "s1", eventAt: NOW_ISO }] })],
    });
    expect(await freshCore.getStatus()).toMatchObject({ paused: true });
  });

  test("rejects corrupted and newer backups without changes", async () => {
    const { core, repo } = await seeded();
    await repo.write((tx) =>
      tx.put("jobs", { ...newJob("import", "import:s1", { sessionId: "s1" }, "p1", NOW_ISO), state: "running", leaseUntil: NOW_ISO }),
    );
    const before = JSON.stringify(await repo.dump());

    await expect(core.restoreBackup("{not json")).rejects.toMatchObject({ code: "backup_invalid" });
    const wrongShape = { format: "second-brain-backup", schemaVersion: 1, data: { messages: "nope" } };
    await expect(core.restoreBackup(JSON.stringify(wrongShape))).rejects.toMatchObject({ code: "backup_invalid" });
    const newer = { format: "second-brain-backup", schemaVersion: 2, createdAt: NOW_ISO, app: "demo", data: {}, plugins: [] };
    await expect(core.restoreBackup(JSON.stringify(newer))).rejects.toMatchObject({ code: "backup_schema_unsupported" });

    expect(JSON.stringify(await repo.dump())).toBe(before);
    expect((await core.getStatus()).paused).toBe(false);
  });

  test("restore marks unknown plugin missing", async () => {
    const { core, repo } = await seeded();
    await repo.write((tx) =>
      tx.put("plugins", {
        id: "ghost.plugin",
        manifest: manifest("ghost.plugin", "connector"),
        state: "enabled",
        error: null,
        builtIn: false,
        installedAt: NOW_ISO,
      }),
    );
    const backup = await core.createBackup();

    const fresh = await createCore(setup().deps);
    const { missingPlugins } = await fresh.restoreBackup(backup.content);
    expect(missingPlugins).toEqual(["ghost.plugin"]);
    expect((await fresh.listPlugins()).find((p) => p.id === "ghost.plugin")).toMatchObject({ state: "missing" });
  });
});

describe("restoreBackup and provider rows", () => {
  test("restore drops the executable path of every provider row", async () => {
    const CODEX = definePlugin({ manifest: manifest("llm.codex", "llm-provider"), llmProvider: { ...createFakeProvider(), auth: "none", executable: "codex" } });
    const { deps } = setup({ extraProviders: [CODEX] });
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.codex", baseUrl: "", model: "", executablePath: "/usr/bin/codex" });
    const file = await core.createBackup();
    const fresh = setup();
    await (await createCore(fresh.deps)).restoreBackup(file.content);
    const rows = (await fresh.repo.dump()).settings.filter((row) => row.id === "provider" || row.id.startsWith("provider:"));
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(row.value).toMatchObject({ executablePath: "" });
  });
});

describe("restoreBackup and the key owner", () => {
  test("restore keeps this machine's key owner", async () => {
    const { deps } = setup({ extraProviders: [OTHER] });
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.fake", apiKey: KEY });
    const file = await core.createBackup();
    await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.other", apiKey: KEY });
    await core.restoreBackup(file.content);
    expect((await core.getProviderSettings()).providers.find((p) => p.id === "llm.other")).toMatchObject({ hasKey: true });
    expect((await core.getProviderSettings()).providers.find((p) => p.id === "llm.fake")).toMatchObject({ hasKey: false });
  });

  test("restore without a local owner assigns the key to the provider active before the restore", async () => {
    const source = setup({ extraProviders: [OTHER] });
    const sourceCore = await createCore(source.deps);
    await sourceCore.saveProviderSettings({ ...SETTINGS, pluginId: "llm.other", apiKey: KEY });
    const file = await sourceCore.createBackup();
    const { deps } = setup({ extraProviders: [OTHER] });
    const core = await createCore(deps);
    await core.saveProviderSettings({ ...SETTINGS, pluginId: "llm.fake" });
    deps.secrets.set(KEY);
    await core.restoreBackup(file.content);
    expect((await core.getProviderSettings()).providers.find((p) => p.id === "llm.fake")).toMatchObject({ hasKey: true });
    expect((await core.getProviderSettings()).providers.find((p) => p.id === "llm.other")).toMatchObject({ hasKey: false });
  });
});
