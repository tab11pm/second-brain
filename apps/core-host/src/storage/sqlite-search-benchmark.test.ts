import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";
import { buildSearchDocuments } from "@second-brain/core";

const enabled = process.env.RUN_SQLITE_SEARCH_BENCH === "1";
const directories: string[] = [];
const connections: DatabaseSync[] = [];
afterEach(async () => {
  connections.splice(0).forEach((db) => db.close());
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

test.skipIf(!enabled)("measures 100 indexed queries over 50k messages and 10k cards", async () => {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-search-bench-"));
  directories.push(directory);
  const db = openDatabase(join(directory, "bench.db"));
  connections.push(db);
  const repo = createSqliteRepository(db);
  const at = "2026-12-01T00:00:00.000Z";
  const startedSeed = performance.now();
  db.exec("BEGIN IMMEDIATE");
  db.prepare("INSERT INTO sessions(id,data) VALUES(?,?)").run("s", JSON.stringify({ id: "s", sourceId: "src", projectId: "p", externalId: "e", locator: "l", title: "benchmark", cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 }));
  const messageInsert = db.prepare("INSERT INTO messages(id,data) VALUES(?,?)");
  for (let index = 0; index < 50_000; index += 1) {
    const id = `m-${index}`;
    messageInsert.run(id, JSON.stringify({ id, sessionId: "s", externalMessageId: id, revision: 1, current: true, role: "user", order: index, maskedText: `shared benchmarktoken message ${index}`, hash: `h-${index}`, eventAt: at, importedAt: at }));
  }
  const cardInsert = db.prepare("INSERT INTO cards(id,data) VALUES(?,?)");
  for (let index = 0; index < 10_000; index += 1) {
    const id = `c-${index}`;
    cardInsert.run(id, JSON.stringify({ id, projectId: "p", sessionId: "s", chunkId: `missing-${index}`, title: `shared benchmarktoken card ${index}`, summary: "", keywords: [], searchQuestions: [], revision: 1, status: "ready", schemaVersion: 1, processorVersion: "p", promptVersion: "p", modelId: "m", inputHash: `h-${index}`, createdAt: at }));
  }
  db.exec("COMMIT");
  await repo.rebuildSearchIndex!(buildSearchDocuments);
  const seedMs = performance.now() - startedSeed;
  const durations: number[] = [];
  for (let index = 0; index < 100; index += 1) {
    const started = performance.now();
    const page = await repo.search!({ text: "benchmarktoken shared", limit: 20, cursor: String((index % 10) * 20) }, new Date(at));
    durations.push(performance.now() - started);
    expect(page.total).toBe(60_000);
    expect(page.items).toHaveLength(20);
  }
  const keptRowid = (db.prepare("SELECT rowid FROM search_docs WHERE doc_id='message:m-11'").get() as { rowid: number }).rowid;
  const updateStarted = performance.now();
  await repo.write((tx) => tx.put("messages", { id: "m-10", sessionId: "s", externalMessageId: "m-10", revision: 2, current: true, role: "user", order: 10, maskedText: "updated private word", hash: "updated", eventAt: at, importedAt: at }));
  const incrementalUpdateMs = performance.now() - updateStarted;
  expect((db.prepare("SELECT rowid FROM search_docs WHERE doc_id='message:m-11'").get() as { rowid: number }).rowid).toBe(keptRowid);
  expect((await repo.search!({ text: "benchmarktoken shared" }, new Date(at))).total).toBe(59_999);
  durations.sort((a, b) => a - b);
  console.info(`sqlite search benchmark: 50000 messages + 10000 cards; seed_ms=${seedMs.toFixed(1)}; incremental_single_message_update_ms=${incrementalUpdateMs.toFixed(2)}; query_count=100; p50_ms=${durations[49]!.toFixed(2)}; p95_ms=${durations[94]!.toFixed(2)}; max_ms=${durations[99]!.toFixed(2)}`);
}, 60_000);
