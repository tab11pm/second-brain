import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { createFakeConnector, fixture, importedWorld, newJob, openImportCore, syncCreated } from "@second-brain/core/testing";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

const directories: string[] = [];
const connections: DatabaseSync[] = [];
afterEach(async () => {
  connections.splice(0).forEach((db) => { try { db.close(); } catch { /* already closed by the test */ } });
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function fileDatabase(name: string) {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-import-"));
  directories.push(directory);
  const path = join(directory, `${name}.db`);
  const db = openDatabase(path);
  connections.push(db);
  return { path, db, repo: createSqliteRepository(db) };
}

test("a new core on the same SQLite file queues no import jobs after a restart", async () => {
  const first = await fileDatabase("restart");
  await importedWorld(first.repo);
  first.db.close();

  const db = openDatabase(first.path);
  connections.push(db);
  const repo = createSqliteRepository(db);
  const { sessions, data } = fixture(12);
  const { core } = await openImportCore(repo, createFakeConnector({ sessions, data }));
  await core.runSync();
  expect(await syncCreated(core, repo)).toBe(0);
});

// Measures one sync with 388 imported sessions and 25 000 card jobs on SQLite. Prints the numbers for the report.
test("one sync with 388 sessions and 25 000 card jobs on SQLite", async () => {
  const { repo } = await fileDatabase("bench");
  const world = await importedWorld(repo, true, 388);
  const seeded = performance.now();
  await repo.write(async (tx) => {
    for (let i = 0; i < 25_000; i += 1) {
      await tx.put("jobs", { ...newJob("card", `card:bench-${i}`, { chunkId: `chunk-${i}`, sessionId: "none" }, "p", "2026-11-11T10:00:00.000Z"), state: "succeeded" });
    }
  });
  const seedMs = performance.now() - seeded;

  const started = performance.now();
  const created = await syncCreated(world.core, repo);
  const syncMs = performance.now() - started;
  const cardJobs = await repo.read((tx) => tx.count("jobs", { type: "card" }));
  console.log(`import-sync bench: seed ${seedMs.toFixed(0)} ms, sync ${syncMs.toFixed(0)} ms, jobs created by sync ${created}, card jobs ${cardJobs}`);
  expect(created).toBe(0);
}, 300_000);
