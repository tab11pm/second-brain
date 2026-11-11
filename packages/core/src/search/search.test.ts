import type { SearchQuery } from "@second-brain/plugin-sdk";
import { expect, test } from "vitest";
import { createMemoryRepository } from "../memory-repository";
import type { AtomRow, CardRow, ChunkRow, MessageRow, SessionRow } from "../rows";
import { searchRecords } from "./search";

const NOW = new Date("2026-11-11T00:00:00.000Z");
const NOW_ISO = "2026-11-11T00:00:00.000Z";

function session(id: string, over: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    sourceId: "src-1",
    projectId: "p-1",
    externalId: `ext-${id}`,
    locator: `loc-${id}`,
    title: null,
    cursor: null,
    lastActivityAt: null,
    missingAt: null,
    issue: null,
    processedThroughOrder: 0,
    sizeBytes: 0,
    ...over,
  };
}

function message(id: string, sessionId: string, text: string, over: Partial<MessageRow> = {}): MessageRow {
  return {
    id,
    sessionId,
    externalMessageId: `ext-${id}`,
    revision: 1,
    current: true,
    role: "user",
    order: 0,
    maskedText: text,
    hash: `hash-${id}`,
    eventAt: null,
    importedAt: NOW_ISO,
    ...over,
  };
}

function card(id: string, over: Partial<CardRow> = {}): CardRow {
  return {
    id,
    projectId: "p-1",
    sessionId: "s-1",
    chunkId: `chunk-${id}`,
    title: "",
    summary: "",
    keywords: [],
    searchQuestions: [],
    revision: 1,
    status: "ready",
    schemaVersion: 1,
    processorVersion: "proc-1",
    promptVersion: "prompt-1",
    modelId: "model-1",
    inputHash: `input-${id}`,
    createdAt: NOW_ISO,
    ...over,
  };
}

function chunk(cardId: string, messageIds: string[]): ChunkRow {
  return {
    id: `chunk-${cardId}`,
    sessionId: "s-1",
    refs: messageIds.map((messageId) => ({ messageId, start: 0, end: 1 })),
    inputHash: `chunk-input-${cardId}`,
    chunkingVersion: "1",
    generation: 1,
  };
}

function atom(id: string, cardId: string, over: Partial<AtomRow> = {}): AtomRow {
  return {
    id,
    cardId,
    type: "fact",
    text: "",
    evidenceRefs: [],
    supersedesAtomId: null,
    confirmationStatus: null,
    ...over,
  };
}

async function seed(rows: {
  sessions?: SessionRow[];
  messages?: MessageRow[];
  cards?: CardRow[];
  chunks?: ChunkRow[];
  atoms?: AtomRow[];
}) {
  const repo = createMemoryRepository();
  await repo.write(async (tx) => {
    for (const s of rows.sessions ?? []) await tx.put("sessions", s);
    for (const m of rows.messages ?? []) await tx.put("messages", m);
    for (const c of rows.cards ?? []) await tx.put("cards", c);
    for (const c of rows.chunks ?? []) await tx.put("chunks", c);
    for (const a of rows.atoms ?? []) await tx.put("atoms", a);
  });
  return repo;
}

function search(repo: Awaited<ReturnType<typeof seed>>, q: SearchQuery) {
  return repo.read((tx) => searchRecords(tx, q, NOW));
}

test("freshness never adds non-matching docs", async () => {
  const repo = await seed({
    sessions: [session("s-1")],
    messages: [
      message("m-old", "s-1", "jwt token", { eventAt: "2026-10-01T00:00:00.000Z" }),
      message("m-new", "s-1", "unrelated text", { eventAt: NOW_ISO }),
    ],
  });
  const page = await search(repo, { text: "jwt", preferFresh: true });
  expect(page.items.map((h) => h.id)).toEqual(["m-old"]);
  expect(page.total).toBe(1);
});

test("empty and whitespace query return empty page without error", async () => {
  const repo = await seed({ sessions: [session("s-1")], messages: [message("m1", "s-1", "jwt")] });
  for (const text of ["", "   ", '"()*"']) {
    expect(await search(repo, { text })).toEqual({ items: [], total: 0, cursor: null, hasMore: false });
  }
});

test("filters by project, source, kind, dates", async () => {
  const repo = await seed({
    sessions: [session("sA"), session("sB", { sourceId: "src-2", projectId: "p-2" })],
    messages: [
      message("m-a1", "sA", "jwt", { eventAt: "2026-10-01T00:00:00.000Z" }),
      message("m-a2", "sB", "jwt", { eventAt: "2026-10-05T00:00:00.000Z" }),
      message("m-a3", "sA", "jwt", { eventAt: null }),
    ],
    cards: [card("c-1", { sessionId: "sA", title: "jwt" })],
    chunks: [chunk("c-1", ["m-a1"])],
  });
  const ids = async (q: Omit<SearchQuery, "text">) => (await search(repo, { text: "jwt", ...q })).items.map((h) => h.id);

  expect(await ids({ projectIds: ["p-2"] })).toEqual(["m-a2"]);
  expect(await ids({ sourceIds: ["src-1"] })).toEqual(["c-1", "m-a1", "m-a3"]);
  expect(await ids({ kinds: ["card"] })).toEqual(["c-1"]);
  expect(await ids({ kinds: ["message"] })).toEqual(["m-a2", "m-a1", "m-a3"]);
  expect(await ids({ from: "2026-10-02T00:00:00.000Z" })).toEqual(["m-a2"]);
  expect(await ids({ to: "2026-10-03T00:00:00.000Z" })).toEqual(["c-1", "m-a1"]);
});

test("messages that are not current, sessions missing and non-ready cards are not indexed", async () => {
  const repo = await seed({
    sessions: [session("s-1")],
    messages: [
      message("m-cur", "s-1", "jwt"),
      message("m-old", "s-1", "jwt", { current: false, revision: 0 }),
      message("m-orphan", "s-missing", "jwt"),
    ],
    cards: [card("c-pending", { title: "jwt", status: "pending" })],
    chunks: [chunk("c-pending", [])],
  });
  const page = await search(repo, { text: "jwt" });
  expect(page.items.map((h) => h.id)).toEqual(["m-cur"]);
});

test("superseded hidden by default, flagged with actuality all", async () => {
  const repo = await seed({
    sessions: [session("s-1")],
    messages: [message("m1", "s-1", "decision")],
    cards: [
      card("c-old", { title: "decision", chunkId: "chunk-c-old" }),
      card("c-new", { title: "decision" }),
      card("c-ok", { title: "decision" }),
    ],
    chunks: [chunk("c-old", ["m1"])],
    atoms: [
      atom("a-old", "c-old"),
      atom("a-new", "c-new", { supersedesAtomId: "a-old", confirmationStatus: "confirmed" }),
      atom("a-ok", "c-ok"),
      // Not confirmed or suggested yet: must not supersede a-ok.
      atom("a-pending", "c-new", { supersedesAtomId: "a-ok", confirmationStatus: null }),
    ],
  });
  const current = await search(repo, { text: "decision" });
  expect(current.items.map((h) => h.id)).toEqual(["c-new", "c-ok", "m1"]);

  const superseded = await search(repo, { text: "decision", actuality: "superseded" });
  expect(superseded.items.map((h) => h.id)).toEqual(["c-old"]);
  expect(superseded.items[0]?.superseded).toBe(true);

  const all = await search(repo, { text: "decision", actuality: "all" });
  expect(all.items.map((h) => [h.id, h.superseded])).toEqual(
    expect.arrayContaining([
      ["c-old", true],
      ["c-new", false],
      ["c-ok", false],
      ["m1", false],
    ]),
  );
});

test("pagination: cursor/hasMore", async () => {
  const messages = Array.from({ length: 25 }, (_, i) =>
    message(`m-${String(i).padStart(2, "0")}`, "s-1", "jwt"),
  );
  const repo = await seed({ sessions: [session("s-1")], messages });
  const first = await search(repo, { text: "jwt", limit: 10 });
  expect(first).toMatchObject({ total: 25, cursor: "10", hasMore: true });
  expect(first.items).toHaveLength(10);
  const second = await search(repo, { text: "jwt", limit: 10, cursor: first.cursor ?? undefined });
  expect(second).toMatchObject({ total: 25, cursor: "20", hasMore: true });
  const third = await search(repo, { text: "jwt", limit: 10, cursor: second.cursor ?? undefined });
  expect(third).toMatchObject({ total: 25, cursor: null, hasMore: false });
  expect(third.items).toHaveLength(5);
  expect((await search(repo, { text: "jwt", cursor: "-3" })).items[0]?.id).toBe("m-00");
  expect((await search(repo, { text: "jwt", cursor: "abc" })).items[0]?.id).toBe("m-00");
});

test("higher term frequency ranks first, then newer event date", async () => {
  const repo = await seed({
    sessions: [session("s-1")],
    messages: [
      message("m-freq", "s-1", "jwt jwt", { eventAt: "2026-01-01T00:00:00.000Z" }),
      message("m-once", "s-1", "jwt", { eventAt: "2026-11-01T00:00:00.000Z" }),
      message("m-older", "s-1", "jwt", { eventAt: "2026-01-01T00:00:00.000Z" }),
      message("m-newer", "s-1", "jwt", { eventAt: "2026-06-01T00:00:00.000Z" }),
    ],
  });
  const page = await search(repo, { text: "jwt" });
  expect(page.items.map((h) => h.id)).toEqual(["m-freq", "m-once", "m-newer", "m-older"]);
});

test("snippet and highlights point at matched terms", async () => {
  const repo = await seed({
    sessions: [session("s-1", { title: "Auth" })],
    messages: [
      message("m1", "s-1", "Some prefix text here. The JWT token expired after refresh. Trailing text."),
      message("m2", "s-1", "Ёлка ошибка"),
    ],
  });
  const jwt = (await search(repo, { text: "jwt token" })).items[0];
  expect(jwt?.title).toBe("Auth");
  expect(jwt?.snippet.length).toBeLessThanOrEqual(200);
  expect(jwt?.highlights.map(([s, e]) => jwt.snippet.slice(s, e))).toEqual(["JWT", "token"]);

  const yo = (await search(repo, { text: "ёлка" })).items[0];
  expect(yo?.title).toBe("Auth");
  expect(yo?.highlights.map(([s, e]) => yo.snippet.slice(s, e))).toEqual(["Ёлка"]);
});

test("message title falls back to the first 80 chars; card date is its latest referenced message", async () => {
  const long = "jwt ".repeat(30).trim();
  const repo = await seed({
    sessions: [session("s-1")],
    messages: [
      message("m-long", "s-1", long, { eventAt: "2026-01-01T00:00:00.000Z" }),
      message("m-late", "s-1", "plain", { eventAt: "2026-09-01T00:00:00.000Z" }),
      message("m-none", "s-1", "plain", { eventAt: null }),
    ],
    cards: [card("c-1", { title: "jwt" })],
    chunks: [chunk("c-1", ["m-long", "m-late", "m-none"])],
  });
  const page = await search(repo, { text: "jwt" });
  const byId = Object.fromEntries(page.items.map((h) => [h.id, h]));
  expect(byId["m-long"]?.title).toBe(long.slice(0, 80));
  expect(byId["c-1"]?.eventAt).toBe("2026-09-01T00:00:00.000Z");
  expect(byId["c-1"]?.aiGenerated).toBe(true);
  expect(byId["m-long"]?.aiGenerated).toBe(false);
});
