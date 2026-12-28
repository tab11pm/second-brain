import type { SourceMessage } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { JobRow, SourceRow } from "../rows";
import { createFakeConnector, fakeContext, type FakeConnector, type FakeSessionData } from "../testing";
import { discoverSource } from "./discover";
import { importSession } from "./import-session";
import { enqueueImports } from "./schedule";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const SOURCE: SourceRow = { id: "src-1", pluginId: "fake", name: "Fake", root: "/fake", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: null };
const ctx = fakeContext(NOW);

const msg = (externalId: string, order: number, text: string): SourceMessage => ({ externalId, role: "user", order, text, eventAt: null });

function first<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
}

// One session "s1" in one project, selected, with the given content.
async function setup(data: FakeSessionData, opts: { pageSize?: number; provider?: unknown } = {}) {
  const repo = createMemoryRepository();
  await repo.write(async (tx) => {
    await tx.put("sources", SOURCE);
    if (opts.provider !== undefined) await tx.put("settings", { id: "provider", value: opts.provider });
  });
  const conn: FakeConnector = createFakeConnector({
    sessions: [{ externalId: "s1", projectPath: "/work/app", title: "s1", lastActivityAt: "2026-11-10T09:00:00.000Z", sizeBytes: 1, locator: "loc-s1" }],
    data: { "loc-s1": data },
    pageSize: opts.pageSize,
  });
  await discoverSource(repo, SOURCE, conn, ctx, NOW);
  await repo.write(async (tx) => {
    for (const p of await tx.all("projects")) await tx.put("projects", { ...p, selected: true });
  });
  return { repo, conn };
}

// Enqueues and runs every queued import once, marking each succeeded (what the scheduler does).
async function syncOnce(repo: Repository, conn: FakeConnector): Promise<void> {
  await enqueueImports(repo, NOW);
  for (const job of (await repo.dump()).jobs) {
    if (job.type !== "import" || job.state !== "queued") continue;
    await importSession(repo, job, conn, ctx, new AbortController().signal, NOW);
    await repo.write((tx) => tx.put("jobs", { ...job, state: "succeeded" }));
  }
}

// Moves every session back to the start and marks it not imported, as a rescan does: a full re-read of the source.
async function rewind(repo: Repository): Promise<void> {
  await repo.write(async (tx) => {
    for (const s of await tx.all("sessions")) await tx.put("sessions", { ...s, cursor: null, importedStamp: null });
  });
}

async function finishCardJobs(repo: Repository): Promise<void> {
  await repo.write(async (tx) => {
    for (const j of await tx.all("jobs", { type: "card" })) await tx.put("jobs", { ...j, state: "succeeded" });
  });
}

describe("importSession", () => {
  test("secret is masked before storage", async () => {
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "use sk-DEMO-not-a-real-key-0000 please")] });
    await syncOnce(repo, conn);
    const dump = await repo.dump();
    expect(JSON.stringify(dump)).not.toContain("sk-DEMO");
    expect(first(dump.messages).maskedText).toBe("use [MASKED:api_key] please");
  });

  test("reimport of unchanged session creates nothing", async () => {
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "hello"), msg("m2", 2, "world")] });
    await syncOnce(repo, conn);
    const before = await repo.dump();
    const job = before.jobs.find((j): j is JobRow => j.type === "import");
    if (!job) throw new Error("no import job");
    await rewind(repo);
    await importSession(repo, job, conn, ctx, new AbortController().signal, NOW);
    const after = await repo.dump();
    expect(after.messages).toEqual(before.messages);
    expect(after.chunks).toEqual(before.chunks);
    expect(after.jobs).toEqual(before.jobs);
  });

  test("changed message gets new revision with same session", async () => {
    const data: FakeSessionData = { messages: [msg("m1", 1, "hello world"), msg("m2", 2, "second")] };
    const { repo, conn } = await setup(data);
    await syncOnce(repo, conn);
    data.messages[0] = msg("m1", 1, "hello there world");
    await rewind(repo);
    await syncOnce(repo, conn);

    const dump = await repo.dump();
    const m1 = dump.messages.filter((m) => m.externalMessageId === "m1");
    expect(m1.map((m) => ({ revision: m.revision, current: m.current })).sort((a, b) => a.revision - b.revision)).toEqual([
      { revision: 1, current: false },
      { revision: 2, current: true },
    ]);
    expect(new Set(dump.messages.map((m) => m.sessionId)).size).toBe(1);
    expect(dump.messages.filter((m) => m.externalMessageId === "m2")).toHaveLength(1);
    expect(first(m1.filter((m) => m.current)).maskedText).toBe("hello there world");
  });

  test("same-size rewrite with stable message ID creates a new revision", async () => {
    const data: FakeSessionData = { messages: [msg("stable", 1, "hello world")] };
    const { repo, conn } = await setup(data);
    await syncOnce(repo, conn);
    data.messages[0] = msg("stable", 1, "hello earth");
    await rewind(repo);
    await syncOnce(repo, conn);
    const versions = (await repo.dump()).messages.filter((message) => message.externalMessageId === "stable");
    expect(versions.map(({ revision, current, maskedText }) => ({ revision, current, maskedText }))).toEqual([
      { revision: 1, current: false, maskedText: "hello world" },
      { revision: 2, current: true, maskedText: "hello earth" },
    ]);
  });

  test("changed message inside the processed range regenerates its chunk", async () => {
    const data: FakeSessionData = { messages: [msg("m1", 1, "hello world"), msg("m2", 2, "second")] };
    const { repo, conn } = await setup(data);
    await syncOnce(repo, conn);
    const before = await repo.dump();
    const chunk = first(before.chunks);
    await finishCardJobs(repo);

    data.messages[0] = msg("m1", 1, "hello there world");
    await rewind(repo);
    await syncOnce(repo, conn);

    const after = await repo.dump();
    const updated = after.chunks.find((c) => c.id === chunk.id);
    const newM1 = after.messages.find((m) => m.externalMessageId === "m1" && m.current);
    expect(updated?.generation).toBe(2);
    expect(updated?.refs.map((r) => r.messageId)).toContain(newM1?.id);
    expect(updated?.inputHash).not.toBe(chunk.inputHash);
    expect(after.jobs.some((j) => j.type === "card" && j.deduplicationKey === `card:${chunk.id}` && j.state === "queued")).toBe(true);
  });

  test("new messages become one card job per chunk, cursor advances past them", async () => {
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "alpha"), msg("m2", 2, "beta")] });
    await syncOnce(repo, conn);
    const dump = await repo.dump();
    const chunk = first(dump.chunks);
    const [m1, m2] = dump.messages.map((m) => m.id);
    expect(chunk.refs.map((r) => r.messageId)).toEqual([m1, m2]);
    const cards = dump.jobs.filter((j) => j.type === "card");
    expect(cards.map((j) => j.deduplicationKey)).toEqual([`card:${chunk.id}`]);
    expect(first(cards).payload).toEqual({ chunkId: chunk.id, sessionId: first(dump.sessions).id });
    expect(first(dump.sessions)).toMatchObject({ cursor: "2", processedThroughOrder: 2 });
  });

  test("fresh messages at order zero are chunked on first import", async () => {
    const { repo, conn } = await setup({ messages: [msg("m0", 0, "first-line message")] });
    await syncOnce(repo, conn);
    const dump = await repo.dump();
    expect(dump.messages).toHaveLength(1);
    expect(dump.chunks).toHaveLength(1);
    expect(dump.chunks[0]?.refs).toEqual([{ messageId: dump.messages[0]?.id, start: 0, end: 18 }]);
    expect(dump.jobs.some((job) => job.type === "card")).toBe(true);
  });

  test("provider setting limits the chunk size", async () => {
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "abcdefghij")] }, { provider: { maxInputChars: 5 } });
    await syncOnce(repo, conn);
    expect((await repo.dump()).chunks).toHaveLength(2);
  });

  test("paginated import reads until hasMore is false", async () => {
    const messages = [1, 2, 3, 4, 5].map((n) => msg(`m${n}`, n, `text ${n}`));
    const { repo, conn } = await setup({ messages }, { pageSize: 2 });
    await syncOnce(repo, conn);
    const dump = await repo.dump();
    expect(dump.messages).toHaveLength(5);
    expect(first(dump.sessions).cursor).toBe("5");
    expect(conn.readCalls).toBe(3);
  });

  test("unknown_format fails the job without moving the cursor", async () => {
    const issue = { kind: "unknown_format" as const, locator: "loc-s1", detail: "no parser for v9" };
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "hello")], issues: [issue] });
    await enqueueImports(repo, NOW);
    const job = first((await repo.dump()).jobs);
    await expect(importSession(repo, job, conn, ctx, new AbortController().signal, NOW)).rejects.toMatchObject({
      code: "unknown_format",
      retryable: false,
    });
    const dump = await repo.dump();
    expect(dump.messages).toEqual([]);
    expect(first(dump.sessions)).toMatchObject({ cursor: null, issue });
  });

  test("aborted import writes nothing", async () => {
    const { repo, conn } = await setup({ messages: [msg("m1", 1, "hello")] });
    await enqueueImports(repo, NOW);
    const job = first((await repo.dump()).jobs);
    const controller = new AbortController();
    controller.abort();
    await importSession(repo, job, conn, ctx, controller.signal, NOW);
    const dump = await repo.dump();
    expect(dump.messages).toEqual([]);
    expect(dump.chunks).toEqual([]);
    expect(first(dump.sessions).cursor).toBeNull();
    expect(conn.readCalls).toBe(0);
  });
});

test("a page reads only the messages it names, never the whole session", async () => {
  const messages = Array.from({ length: 120 }, (_, i) => msg(`m${i}`, i, `text ${i}`));
  const { repo, conn } = await setup({ messages }, { pageSize: 50 });
  await enqueueImports(repo, NOW);
  const job = first((await repo.dump()).jobs.filter((j) => j.type === "import"));
  const keysRead: string[][] = [];
  const counting: Repository = {
    ...repo,
    read: (fn) => repo.read((tx) => fn({ get: tx.get, count: tx.count, all: (store, where) => { if (store === "messages") keysRead.push(Object.keys(where ?? {})); return tx.all(store, where); } })),
  };
  await importSession(counting, job, conn, ctx, new AbortController().signal, NOW);
  expect(keysRead.length).toBeGreaterThan(0);
  expect(keysRead.every((keys) => keys.includes("externalMessageId"))).toBe(true);
});
