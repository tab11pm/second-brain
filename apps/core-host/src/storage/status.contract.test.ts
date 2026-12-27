import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createCore, createMemoryRepository, type JobRow } from "@second-brain/core";
import { setup } from "@second-brain/core/testing";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

// The same jobs in both repositories: getStatus must count them the same way.
const job = (type: JobRow["type"], key: string, state: JobRow["state"], error: JobRow["error"] = null): JobRow => ({
  id: key,
  type,
  deduplicationKey: key,
  payload: {},
  state,
  attempts: 0,
  nextAttemptAt: null,
  leaseUntil: null,
  blockedReason: null,
  error,
  projectId: "p1",
  createdAt: "2026-12-27T10:00:00.000Z",
  updatedAt: "2026-12-27T10:00:00.000Z",
});
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("getStatus counts by type", () => {
  test("memory and SQLite agree", async () => {
    const directory = await mkdtemp(join(tmpdir(), "status-contract-"));
    directories.push(directory);
    const db = openDatabase(join(directory, "status.db"));
    const sqlite = createSqliteRepository(db);
    const memory = createMemoryRepository();
    const jobs = [
      job("import", "import:a", "succeeded"),
      job("import", "import:b", "cancelled"),
      job("card", "card:c", "succeeded"),
      job("card", "card:d", "failed", { code: "x", message: "x", retryable: false }),
      job("card", "card:e", "queued"),
    ];
    for (const repo of [memory, sqlite]) {
      await repo.write(async (tx) => {
        for (const job of jobs) await tx.put("jobs", job);
      });
    }
    const fromMemory = await (await createCore(setup({ repo: memory }).deps)).getStatus();
    const fromSqlite = await (await createCore(setup({ repo: sqlite }).deps)).getStatus();
    expect(fromSqlite.jobCountsByType).toEqual(fromMemory.jobCountsByType);
    expect(fromSqlite.jobCountsByType.import).toEqual({ queued: 0, running: 0, succeeded: 1, retry_wait: 0, failed: 0, cancelled: 1 });
    expect(fromSqlite.jobCountsByType.card).toMatchObject({ succeeded: 1, failed: 1, queued: 1 });
    db.close();
  });
});
