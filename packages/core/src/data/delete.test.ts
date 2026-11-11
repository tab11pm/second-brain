import { describe, expect, test } from "vitest";
import { createCore } from "../create-core";
import { newJob } from "../import/schedule";
import { createFakeConnector } from "../testing";
import { NOW_ISO, atom, card, chunk, message, project, session, setup } from "../testing/core-fixtures";

// One selected project with one session, imported once. Returns the core and the session id.
async function importedSession() {
  const connector = createFakeConnector({
    sessions: [{ externalId: "e1", projectPath: "/work/a", title: "Demo", lastActivityAt: NOW_ISO, sizeBytes: 10, locator: "loc1" }],
    data: { loc1: { messages: [{ externalId: "m1", role: "user", order: 0, text: "hello", eventAt: NOW_ISO }] } },
  });
  const { repo, deps } = setup({ connector });
  const core = await createCore(deps);
  await core.runSync();
  const [project] = await core.listProjects();
  if (!project) throw new Error("sync created no project");
  await core.updateProjectSelection(project.id, { selected: true, importFrom: null, exclusions: [] });
  await core.runSync();
  await core.tick();
  const [row] = (await repo.dump()).sessions;
  if (!row) throw new Error("session was not imported");
  return { core, repo, sessionId: row.id };
}

describe("deleteSession", () => {
  test("delete removes cards and cancels jobs", async () => {
    const { repo, deps } = setup();
    const core = await createCore(deps);
    await repo.write(async (tx) => {
      await tx.put("projects", project("p1", "/work/a", "src1"));
      await tx.put("sessions", session("s1", "p1"));
      await tx.put("sessions", session("s2", "p1"));
      await tx.put("messages", message("m1", "s1", 0, "zebrafish notes"));
      await tx.put("chunks", chunk("c1", "s1", ["m1"]));
      await tx.put("cards", card("k1", "c1", "Tanks"));
      await tx.put("atoms", atom("a1", "k1"));
      await tx.put("jobs", newJob("card", "card:c1", { chunkId: "c1", sessionId: "s1" }, "p1", NOW_ISO));
      await tx.put("jobs", newJob("import", "import:s1", { sessionId: "s1" }, "p1", NOW_ISO));
      await tx.put("jobs", newJob("import", "import:s2", { sessionId: "s2" }, "p1", NOW_ISO));
    });
    await core.deleteSession("s1", { exclude: false });
    const dump = await repo.dump();
    expect(dump.sessions.map((s) => s.id)).toEqual(["s2"]);
    expect(dump.messages).toEqual([]);
    expect(dump.chunks).toEqual([]);
    expect(dump.cards).toEqual([]);
    expect(dump.atoms).toEqual([]);
    expect(Object.fromEntries(dump.jobs.map((j) => [j.deduplicationKey, j.state]))).toEqual({
      "card:c1": "cancelled",
      "import:s1": "cancelled",
      "import:s2": "queued",
    });
    expect(await core.listTombstones()).toEqual([]);
    await expect(core.deleteSession("nope", { exclude: false })).rejects.toMatchObject({ code: "not_found" });
  });

  test("delete with exclude survives resync", async () => {
    const { core, repo, sessionId } = await importedSession();
    await core.deleteSession(sessionId, { exclude: true });
    await core.runSync();
    await core.tick();
    expect((await core.listProjects())[0]?.sessions).toEqual([]);
    expect((await repo.dump()).messages).toEqual([]);
    expect(await core.listTombstones()).toEqual([
      expect.objectContaining({ externalId: "e1", reason: "user_excluded" }),
    ]);
  });

  test("delete without exclude allows reimport", async () => {
    const { core, repo, sessionId } = await importedSession();
    await core.deleteSession(sessionId, { exclude: false });
    expect(await core.listTombstones()).toEqual([]);
    await core.runSync();
    await core.tick();
    expect((await repo.dump()).messages).toHaveLength(1);
  });

  test("removing a tombstone lets the next sync import the session again", async () => {
    const { core, repo, sessionId } = await importedSession();
    await core.deleteSession(sessionId, { exclude: true });
    const [tombstone] = await core.listTombstones();
    if (!tombstone) throw new Error("no tombstone");
    await core.removeTombstone(tombstone.id);
    await expect(core.removeTombstone(tombstone.id)).rejects.toMatchObject({ code: "not_found" });
    await core.runSync();
    await core.tick();
    expect((await repo.dump()).messages).toHaveLength(1);
  });
});
