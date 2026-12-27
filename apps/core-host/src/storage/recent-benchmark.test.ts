import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { buildSearchDocuments } from "@second-brain/core";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

// 25 000 cards and 100 000 atoms: every listing call must stay under 200 ms.
const directories: string[] = [];
const connections: DatabaseSync[] = [];
afterEach(async () => {
  connections.splice(0).forEach((db) => db.close());
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const CARDS = 25_000;
const TYPES = ["fact", "decision", "problem", "solution"] as const;
const dayOf = (i: number) => new Date(Date.UTC(2026, 0, 1) + (i % 360) * 86_400_000 + (i % 24) * 3_600_000).toISOString();

test("listRecentCards and listReplacements stay under 200 ms at 25 000 cards and 100 000 atoms", async () => {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-recent-bench-"));
  directories.push(directory);
  const db = openDatabase(join(directory, "bench.db"));
  connections.push(db);
  const repo = createSqliteRepository(db);

  const seedStarted = performance.now();
  db.exec("BEGIN IMMEDIATE");
  const insert = (table: string) => db.prepare(`INSERT INTO ${table}(id,data) VALUES(?,?)`);
  const sessions = insert("sessions");
  for (let s = 0; s < 100; s += 1) {
    sessions.run(`s${s}`, JSON.stringify({ id: `s${s}`, sourceId: "src", projectId: `p${s % 5}`, externalId: `e${s}`, locator: `l${s}`, title: `session ${s}`, cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 }));
  }
  const messages = insert("messages");
  const chunks = insert("chunks");
  const cards = insert("cards");
  const atoms = insert("atoms");
  for (let i = 0; i < CARDS; i += 1) {
    const at = dayOf(i);
    const sessionId = `s${i % 100}`;
    messages.run(`m${i}`, JSON.stringify({ id: `m${i}`, sessionId, externalMessageId: `m${i}`, revision: 1, current: true, role: "user", order: i, maskedText: `benchmark decision text ${i}`, hash: `h${i}`, eventAt: at, importedAt: at }));
    chunks.run(`k${i}`, JSON.stringify({ id: `k${i}`, sessionId, refs: [{ messageId: `m${i}`, start: 0, end: 1 }], inputHash: `h${i}`, chunkingVersion: "v1", generation: 1 }));
    const status = i % 100 === 99 ? "pending" : "ready";
    cards.run(`c${i}`, JSON.stringify({ id: `c${i}`, projectId: `p${i % 5}`, sessionId, chunkId: `k${i}`, title: `карточка ${i}`, summary: "summary", keywords: [], searchQuestions: [], revision: 1, status, schemaVersion: 1, processorVersion: "p", promptVersion: "p", modelId: "m", inputHash: `h${i}`, createdAt: at }));
    for (let j = 0; j < 4; j += 1) {
      // The second atom of the first 50 cards suggests replacing an atom of the card 1000 positions later.
      const suggested = j === 1 && i < 50;
      atoms.run(`a${i}_${j}`, JSON.stringify({ id: `a${i}_${j}`, cardId: `c${i}`, type: TYPES[j], text: `атом ${i}.${j}`, evidenceRefs: [`m${i}`], supersedesAtomId: suggested ? `a${i + 1000}_0` : null, confirmationStatus: suggested ? "suggested" : null }));
    }
  }
  db.exec("COMMIT");
  await repo.rebuildSearchIndex!(buildSearchDocuments);
  const seedMs = performance.now() - seedStarted;

  const since = "2026-09-27T00:00:00.000Z";
  // A cursor 5 000 cards deep, reached by walking the pages.
  let deepCursor: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    const next = await repo.listRecentCards!({ limit: 50, cursor: deepCursor });
    if (!next.cursor) break;
    deepCursor = next.cursor;
  }
  const cursorAt = (await repo.listRecentCards!({ limit: 20 })).cursor ?? undefined;
  const cases: [string, () => Promise<unknown>][] = [
    ["recent first page, all time", () => repo.listRecentCards!({ limit: 20 })],
    ["recent first page, since 3 months", () => repo.listRecentCards!({ since, limit: 20 })],
    ["recent decisions, all time", () => repo.listRecentCards!({ types: ["decision"], limit: 20 })],
    ["recent problems since 3 months", () => repo.listRecentCards!({ since, types: ["problem"], limit: 20 })],
    ["recent next page", () => repo.listRecentCards!({ limit: 20, cursor: cursorAt })],
    ["recent deep page (50 per page)", () => repo.listRecentCards!({ limit: 50, cursor: deepCursor })],
    ["replacements", () => repo.listReplacements!()],
  ];
  const report: string[] = [];
  for (const [name, run] of cases) {
    const durations: number[] = [];
    let last: unknown;
    for (let round = 0; round < 5; round += 1) {
      const started = performance.now();
      last = await run();
      durations.push(performance.now() - started);
    }
    durations.sort((a, b) => a - b);
    report.push(`${name}: p50=${durations[2]!.toFixed(1)}ms max=${durations[4]!.toFixed(1)}ms`);
    expect(durations[4], name).toBeLessThan(200);
    expect(last, name).toBeDefined();
  }
  const first = await repo.listRecentCards!({ limit: 20 });
  expect(first.total).toBe(CARDS - 250);
  expect(first.items).toHaveLength(20);
  expect(first.counts.decision).toBeGreaterThan(0);
  console.info(`recent benchmark: 25000 cards (250 pending) + 100000 atoms; seed_ms=${seedMs.toFixed(0)}; ${report.join("; ")}`);
}, 180_000);
