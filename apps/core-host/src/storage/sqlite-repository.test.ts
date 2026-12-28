import { mkdtemp, rm } from "node:fs/promises";
import { linkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { runImportSyncContract, runRepositoryContract } from "@second-brain/core/testing";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

const directories: string[] = [];
const connections: DatabaseSync[] = [];
const databasePaths: string[] = [];
async function database() {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-"));
  directories.push(directory);
  const path = join(directory, "test.db");
  databasePaths.push(path);
  const db = openDatabase(path);
  connections.push(db);
  return createSqliteRepository(db);
}

afterEach(async () => {
  connections.splice(0).forEach((db) => db.close());
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

runRepositoryContract("sqlite repository", database);
runImportSyncContract("sqlite repository", database);

test("failed writes release the queue and reads wait for a write snapshot", async () => {
  const repo = await database();
  let release!: () => void;
  let started!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const pendingWrite = repo.write(async (tx) => {
    await tx.put("settings", { id: "queue", value: { paused: true } });
    started();
    await gate;
    throw new Error("rollback");
  });
  await entered;
  const pendingRead = repo.read((tx) => tx.get("settings", "queue"));
  release();
  await expect(pendingWrite).rejects.toThrow("rollback");
  expect(await pendingRead).toBeUndefined();
  await repo.write((tx) => tx.put("settings", { id: "queue", value: { paused: false } }));
  expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: false } });
});

test("all rejects unsafe field identifiers", async () => {
  const repo = await database();
  await expect(repo.read((tx) => tx.all("projects", { "id) OR 1=1 --": "x" } as never))).rejects.toThrow("Invalid repository field");
});

test("failed replaceAll rolls back and leaves the queue usable", async () => {
  const repo = await database();
  await repo.write((tx) => tx.put("settings", { id: "queue", value: { paused: true } }));
  const invalid = { settings: [{ id: "broken", value: 1n }] } as unknown as Parameters<typeof repo.replaceAll>[0];
  await expect(repo.replaceAll(invalid)).rejects.toThrow();
  expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: true } });
  await repo.write((tx) => tx.put("settings", { id: "after", value: true }));
  expect(await repo.read((tx) => tx.get("settings", "after"))).toEqual({ id: "after", value: true });
});

test("SQLite search indexes writes transactionally and supports Unicode literals", async () => {
  const repo = await database();
  await repo.write(async (tx) => {
    await tx.put("sessions", { id: "s", sourceId: "src", projectId: "p", externalId: "e", locator: "l", title: "Проект", cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 });
    await tx.put("messages", { id: "m", sessionId: "s", externalMessageId: "m", revision: 1, current: true, role: "user", order: 0, maskedText: "Путь к файлу C:/src/Ёлка.ts", hash: "h", eventAt: "2026-12-01T00:00:00.000Z", importedAt: "2026-12-01T00:00:00.000Z" });
    await tx.put("messages", { id: "keep", sessionId: "s", externalMessageId: "keep", revision: 1, current: true, role: "user", order: 1, maskedText: "another indexed item", hash: "keep", eventAt: null, importedAt: "2026-12-01T00:00:00.000Z" });
  });
  const db = connections.at(-1)!;
  const stableRowId = (db.prepare("SELECT rowid FROM search_docs WHERE doc_id='message:keep'").get() as { rowid: number }).rowid;
  expect((await repo.search!({ text: "ёлка" }, new Date("2026-12-09T00:00:00.000Z"))).items.map((item) => item.id)).toEqual(["m"]);
  await repo.write((tx) => tx.put("messages", { id: "m", sessionId: "s", externalMessageId: "m", revision: 2, current: true, role: "user", order: 0, maskedText: "Nothing relevant", hash: "h2", eventAt: null, importedAt: "2026-12-01T00:00:00.000Z" }));
  expect((db.prepare("SELECT rowid FROM search_docs WHERE doc_id='message:keep'").get() as { rowid: number }).rowid).toBe(stableRowId);
  expect((await repo.search!({ text: "ёлка" }, new Date())).total).toBe(0);
  await repo.write((tx) => tx.delete("messages", "m"));
  expect((await repo.search!({ text: "nothing" }, new Date())).total).toBe(0);
});

test("SQLite search applies BM25 paging, prefix terms, and freshness ranking in SQL", async () => {
  const repo = await database();
  await repo.write(async (tx) => {
    await tx.put("sessions", { id: "s", sourceId: "src", projectId: "p", externalId: "e", locator: "l", title: null, cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 });
    for (const [id, eventAt] of [["old", "2026-01-01T00:00:00.000Z"], ["new", "2026-12-08T00:00:00.000Z"]] as const) {
      await tx.put("messages", { id, sessionId: "s", externalMessageId: id, revision: 1, current: true, role: "user", order: 0, maskedText: "prefixable term", hash: id, eventAt, importedAt: eventAt });
    }
  });
  const page = await repo.search!({ text: "prefix*", preferFresh: true, limit: 1 }, new Date("2026-12-09T00:00:00.000Z"));
  expect(page).toMatchObject({ total: 2, hasMore: true, cursor: "1" });
  expect(page.items.map(({ id }) => id)).toEqual(["new"]);
});

test("SQLite freshness applies a 120-day half-life and leaves future and missing dates unpenalized", async () => {
  const repo = await database();
  const now = new Date("2026-12-09T00:00:00.000Z");
  await repo.write(async (tx) => {
    await tx.put("sessions", { id: "s", sourceId: "src", projectId: "p", externalId: "e", locator: "l", title: null, cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 });
    await tx.put("messages", { id: "older", sessionId: "s", externalMessageId: "older", revision: 1, current: true, role: "user", order: 0, maskedText: "alpha rare ".repeat(20), hash: "older", eventAt: "2026-11-09T00:00:00.000Z", importedAt: "2026-11-09T00:00:00.000Z" });
    await tx.put("messages", { id: "recent", sessionId: "s", externalMessageId: "recent", revision: 1, current: true, role: "user", order: 1, maskedText: `alpha rare ${"filler ".repeat(1_000)}`, hash: "recent", eventAt: "2026-12-09T00:00:00.000Z", importedAt: "2026-12-09T00:00:00.000Z" });
    await tx.put("messages", { id: "future", sessionId: "s", externalMessageId: "future", revision: 1, current: true, role: "user", order: 2, maskedText: "alpha rare", hash: "future", eventAt: "2026-12-10T00:00:00.000Z", importedAt: "2026-12-10T00:00:00.000Z" });
    await tx.put("messages", { id: "unknown", sessionId: "s", externalMessageId: "unknown", revision: 1, current: true, role: "user", order: 3, maskedText: "alpha rare", hash: "unknown", eventAt: null, importedAt: "2026-12-09T00:00:00.000Z" });
  });
  const db = connections.at(-1)!;
  const scores = db.prepare("SELECT d.doc_id, -bm25(search_fts, 10.0, 1.0) AS relevance FROM search_fts JOIN search_docs d ON d.rowid=search_fts.rowid WHERE search_fts MATCH ?").all('"alpha" "rare"') as { doc_id: string; relevance: number }[];
  const olderRelevance = scores.find(({ doc_id }) => doc_id === "message:older")!.relevance;
  const recentRelevance = scores.find(({ doc_id }) => doc_id === "message:recent")!.relevance;
  const relevanceRatio = olderRelevance / recentRelevance;
  expect(relevanceRatio * 2 ** (-30 / 120)).toBeGreaterThan(1);
  expect(relevanceRatio * 2 ** (-30 / 5)).toBeLessThan(1);
  const ranked = await repo.search!({ text: "alpha rare", preferFresh: true, limit: 10 }, now);
  expect(ranked.items.findIndex(({ id }) => id === "older")).toBeLessThan(ranked.items.findIndex(({ id }) => id === "recent"));
  expect(ranked.items.findIndex(({ id }) => id === "future")).toBeLessThan(ranked.items.findIndex(({ id }) => id === "older"));
  expect(ranked.items.findIndex(({ id }) => id === "unknown")).toBeLessThan(ranked.items.findIndex(({ id }) => id === "older"));
});

test("snapshots round-trip data and reject live or foreign database paths safely", async () => {
  const repo = await database();
  const path = databasePaths.at(-1)!;
  const directory = directories.at(-1)!;
  await repo.write((tx) => tx.put("settings", { id: "queue", value: { paused: true } }));
  const snapshot = join(directory, "export.db");
  expect(await repo.snapshotTo!(snapshot)).toMatchObject({ sizeBytes: expect.any(Number), createdAt: expect.any(String) });
  expect(await repo.snapshotTo!(join(directory, "new", "nested", "export.db"))).toMatchObject({ sizeBytes: expect.any(Number) });
  await expect(repo.snapshotTo!(path)).rejects.toMatchObject({ code: "backup_failed" });
  const liveAlias = join(directory, "live-alias.db");
  symlinkSync(path, liveAlias);
  await expect(repo.snapshotTo!(liveAlias)).rejects.toMatchObject({ code: "backup_failed" });
  const liveHardlink = join(directory, "live-hardlink.db");
  linkSync(path, liveHardlink);
  await expect(repo.snapshotTo!(liveHardlink)).rejects.toMatchObject({ code: "backup_failed" });
  const foreign = join(directory, "foreign.db");
  const foreignDb = new DatabaseSync(foreign);
  foreignDb.exec("CREATE TABLE unrelated (id TEXT)");
  foreignDb.close();
  let validated = false;
  await expect(repo.swapFrom!(foreign, async () => undefined, async () => { validated = true; })).rejects.toMatchObject({ code: "backup_invalid" });
  expect(validated).toBe(false);
  expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: true } });
  await expect(repo.swapFrom!(path, async () => undefined)).rejects.toMatchObject({ code: "backup_invalid" });
  await expect(repo.swapFrom!(liveAlias, async () => undefined)).rejects.toMatchObject({ code: "backup_invalid" });
  await expect(repo.swapFrom!(liveHardlink, async () => undefined)).rejects.toMatchObject({ code: "backup_invalid" });
  await repo.swapFrom!(snapshot, async (tx) => tx.put("settings", { id: "restored", value: true }));
  expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: true } });
  expect(await repo.read((tx) => tx.get("settings", "restored"))).toEqual({ id: "restored", value: true });
});

test("snapshot validation rejects malformed store rows before restore quiesces", async () => {
  const repo = await database();
  const snapshot = join(directories.at(-1)!, "invalid-row.db");
  await repo.write((tx) => tx.put("settings", { id: "queue", value: { paused: false } }));
  await repo.snapshotTo!(snapshot);
  const candidate = new DatabaseSync(snapshot);
  candidate.prepare("INSERT INTO settings (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data=excluded.data").run("broken", "null");
  candidate.close();
  let quiesced = false;
  await expect(repo.swapFrom!(snapshot, async () => undefined, async () => { quiesced = true; })).rejects.toMatchObject({ code: "backup_invalid" });
  expect(quiesced).toBe(false);
  expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual({ id: "queue", value: { paused: false } });
});

test("putting new messages does not scan the session's chunks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-"));
  directories.push(directory);
  const db = openDatabase(join(directory, "test.db"));
  connections.push(db);
  let chunkScans = 0;
  // Counts statements that read chunks; the connection methods are bound so the wrapped database still works.
  const counted = new Proxy(db, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown;
      if (key !== "prepare") return typeof value === "function" ? value.bind(target) : value;
      return (sql: string) => {
        if (sql.includes("FROM chunks")) chunkScans += 1;
        return target.prepare(sql);
      };
    },
  });
  const repo = createSqliteRepository(counted);
  await repo.write(async (tx) => {
    for (let i = 0; i < 200; i += 1) {
      await tx.put("messages", { id: `m${i}`, sessionId: "s1", externalMessageId: `e${i}`, revision: 1, current: true, role: "user", order: i, maskedText: "hi", hash: "h", eventAt: null, importedAt: "2026-11-11T10:00:00.000Z" });
    }
  });
  expect(chunkScans).toBe(0);
  expect(await repo.read((tx) => tx.all("messages", { sessionId: "s1" }))).toHaveLength(200);
});
