import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, test } from "vitest";
import {
  buildSearchDocuments,
  createMemoryRepository,
  listRecentCardsFrom,
  listReplacementsFrom,
  type Repository,
  type WriteTx,
} from "@second-brain/core";
import { atom, card, chunk, message, project, session } from "@second-brain/core/testing";
import type { RecentPage, RecentQuery, ReplacementDto } from "@second-brain/plugin-sdk";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

// One dataset, two implementations: the generic ReadTx code (memory repository) and the SQLite query.
const directories: string[] = [];
const connections: DatabaseSync[] = [];
afterEach(async () => {
  connections.splice(0).forEach((db) => db.close());
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const day = (d: number) => `2026-12-${String(d).padStart(2, "0")}T10:00:00.000Z`;

async function seed(tx: WriteTx) {
  await tx.put("projects", project("p1", "/p1", "src1"));
  await tx.put("projects", project("p2", "/p2", "src1"));
  for (const s of [session("s1", "p1"), session("s2", "p2"), session("s3", "p1")]) await tx.put("sessions", s);
  const messages = [
    message("m1", "s1", 1, "первое", { eventAt: day(20) }),
    message("m2", "s1", 2, "второе", { eventAt: day(10) }),
    message("m3", "s2", 1, "без даты", { eventAt: null }),
    message("m4", "s2", 2, "тот же день", { eventAt: day(20) }),
    message("m5", "s2", 3, "старое", { eventAt: "2026-09-01T10:00:00.000Z" }),
    message("m6", "s3", 1, "удаляемая сессия", { eventAt: day(15) }),
  ];
  for (const m of messages) await tx.put("messages", m);
  const chunks = [
    chunk("k1", "s1", ["m1"]),
    chunk("k2", "s1", ["m2"]),
    chunk("k3", "s2", ["m3"]),
    chunk("k4", "s2", ["m4"]),
    chunk("k5", "s2", ["m5"]),
    chunk("k6", "s3", ["m6"]),
  ];
  for (const c of chunks) await tx.put("chunks", c);
  const cards = [
    { ...card("c01", "k1", "Решение по базе"), projectId: "p1", sessionId: "s1" },
    { ...card("c02", "k2", "Проблема сборки"), projectId: "p1", sessionId: "s1" },
    { ...card("c03", "k3", "Без даты"), projectId: "p2", sessionId: "s2" },
    { ...card("c04", "k4", "Новое решение"), projectId: "p2", sessionId: "s2" },
    { ...card("c05", "k5", "Старая карточка"), projectId: "p2", sessionId: "s2" },
    { ...card("c06", "k6", "Удаляемая"), projectId: "p1", sessionId: "s3" },
    { ...card("c07", "k1", "В работе"), projectId: "p1", sessionId: "s1", status: "pending" as const },
    { ...card("c08", "k1", "Без сессии"), projectId: "p1", sessionId: "gone" },
  ];
  for (const c of cards) await tx.put("cards", c);
  const atoms = [
    atom("a-old", "c01", { type: "decision", text: "старое решение: хранить в файлах" }),
    atom("a-fact", "c01", { type: "fact", text: "факт про базу" }),
    atom("a-prob", "c02", { type: "problem", text: "сборка падает" }),
    atom("a-prob2", "c02", { type: "problem", text: "сборка падает на Windows", supersedesAtomId: "a-prob", confirmationStatus: "confirmed" }),
    atom("a-dec3", "c03", { type: "decision", text: "без даты" }),
    atom("a-new", "c04", { type: "decision", text: "новое решение: хранить в SQLite", supersedesAtomId: "a-old", confirmationStatus: "suggested" }),
    atom("a-sol", "c05", { type: "solution", text: "обходной путь" }),
    atom("a-c06", "c06", { type: "decision", text: "в удалённой сессии" }),
    atom("a-c07", "c07", { type: "fact", text: "в работе" }),
    atom("a-c08", "c08", { type: "decision", text: "без сессии" }),
  ];
  for (const a of atoms) await tx.put("atoms", a);
}

// The session of c06 is deleted after the seed: its cards must leave the listing.
async function addLateCard(tx: WriteTx) {
  await tx.put("messages", message("m9", "s1", 9, "поздняя", { eventAt: day(25) }));
  await tx.put("chunks", chunk("k9", "s1", ["m9"]));
  await tx.put("cards", { ...card("c09", "k9", "Новая карточка"), projectId: "p1", sessionId: "s1" });
}

type Api = { list(q: RecentQuery): Promise<RecentPage>; replacements(): Promise<ReplacementDto[]> };

async function openBackends(): Promise<{ memory: Api; sqlite: Api; repos: { memory: Repository; sqlite: Repository } }> {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-recent-"));
  directories.push(directory);
  const db = openDatabase(join(directory, "recent.db"));
  connections.push(db);
  const sqlite = createSqliteRepository(db);
  const memory = createMemoryRepository();
  await memory.write(seed);
  await sqlite.write(seed);
  await sqlite.rebuildSearchIndex!(buildSearchDocuments);
  await memory.write(async (tx) => tx.delete("sessions", "s3"));
  await sqlite.write(async (tx) => tx.delete("sessions", "s3"));
  return {
    repos: { memory, sqlite },
    memory: {
      list: (q) => memory.read((tx) => listRecentCardsFrom(tx, q)),
      replacements: () => memory.read((tx) => listReplacementsFrom(tx)),
    },
    sqlite: {
      list: (q) => sqlite.listRecentCards!(q),
      replacements: () => sqlite.listReplacements!(),
    },
  };
}

const ids = (page: RecentPage) => page.items.map((item) => item.id);
const ALL_IDS = ["c01", "c04", "c02", "c05", "c03"];

describe.each(["memory", "sqlite"] as const)("recent cards on %s", (name) => {
  const pick = async (b: Awaited<ReturnType<typeof openBackends>>) => (name === "memory" ? b.memory : b.sqlite);

  test("lists ready cards of existing sessions, newest first, null eventAt last", async () => {
    const api = await pick(await openBackends());
    const page = await api.list({});
    expect(ids(page)).toEqual(ALL_IDS);
    expect(page.total).toBe(5);
    expect(page.hasMore).toBe(false);
    expect(page.cursor).toBeNull();
    expect(page.counts).toEqual({ fact: 1, decision: 3, problem: 2, solution: 1, constraint: 0 });
    const byId = Object.fromEntries(page.items.map((item) => [item.id, item]));
    expect(byId.c01).toMatchObject({ title: "Решение по базе", projectId: "p1", sourceId: "src1", eventAt: day(20), superseded: true });
    expect(byId.c04).toMatchObject({ projectId: "p2", eventAt: day(20), superseded: false });
    expect(byId.c02).toMatchObject({ superseded: true, eventAt: day(10) });
    expect(byId.c03!.eventAt).toBeNull();
    expect(byId.c02!.atoms).toEqual([
      { id: "a-prob", type: "problem", text: "сборка падает" },
      { id: "a-prob2", type: "problem", text: "сборка падает на Windows" },
    ]);
  });

  test("since keeps cards with an eventAt on or after the date", async () => {
    const api = await pick(await openBackends());
    const page = await api.list({ since: day(1) });
    expect(ids(page)).toEqual(["c01", "c04", "c02"]);
    expect(page.total).toBe(3);
    expect(page.counts).toEqual({ fact: 1, decision: 2, problem: 2, solution: 0, constraint: 0 });
  });

  test("types keeps cards with a matching atom and filters their atoms, counts ignore types", async () => {
    const api = await pick(await openBackends());
    const problems = await api.list({ types: ["problem"] });
    expect(ids(problems)).toEqual(["c02"]);
    expect(problems.total).toBe(1);
    expect(problems.counts).toEqual({ fact: 1, decision: 3, problem: 2, solution: 1, constraint: 0 });

    const decisions = await api.list({ types: ["decision"] });
    expect(ids(decisions)).toEqual(["c01", "c04", "c03"]);
    expect(decisions.items[0]!.atoms).toEqual([{ id: "a-old", type: "decision", text: "старое решение: хранить в файлах" }]);
  });

  test("cursor pages have no duplicates or gaps when a newer card appears between pages", async () => {
    const backends = await openBackends();
    const backend = await pick(backends);
    const first = await backend.list({ limit: 2 });
    expect(ids(first)).toEqual(["c01", "c04"]);
    expect(first.hasMore).toBe(true);
    expect(first.cursor).not.toBeNull();

    await (name === "memory" ? backends.repos.memory : backends.repos.sqlite).write(addLateCard);

    const second = await backend.list({ limit: 2, cursor: first.cursor! });
    expect(ids(second)).toEqual(["c02", "c05"]);
    const third = await backend.list({ limit: 2, cursor: second.cursor! });
    expect(ids(third)).toEqual(["c03"]);
    expect(third.hasMore).toBe(false);
    expect(third.cursor).toBeNull();
    expect([...ids(first), ...ids(second), ...ids(third)]).toEqual(ALL_IDS);

    expect(ids(await backend.list({}))[0]).toBe("c09");
  });

  test("rejects a malformed cursor", async () => {
    const api = await pick(await openBackends());
    await expect(api.list({ cursor: "not-a-cursor" })).rejects.toThrow();
  });

  test("replacements are the suggested atoms whose target still exists", async () => {
    const api = await pick(await openBackends());
    expect(await api.replacements()).toEqual([
      {
        atomId: "a-new",
        cardId: "c04",
        projectId: "p2",
        before: { text: "старое решение: хранить в файлах", eventAt: day(20) },
        after: { text: "новое решение: хранить в SQLite", eventAt: day(20) },
      },
    ]);
  });
});

test("both implementations return the same pages and replacements on the same data", async () => {
  const { memory, sqlite } = await openBackends();
  const queries: RecentQuery[] = [
    {},
    { limit: 1 },
    { limit: 3, cursor: undefined },
    { since: day(1) },
    { since: day(1), types: ["fact"] },
    { types: ["decision"], limit: 2 },
    { types: ["solution", "constraint"] },
    { since: "2026-12-31T00:00:00.000Z" },
  ];
  for (const q of queries) expect(await sqlite.list(q), JSON.stringify(q)).toEqual(await memory.list(q));
  expect(await sqlite.replacements()).toEqual(await memory.replacements());
});
