import type { DiscoveredSession } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createMemoryRepository } from "../memory-repository";
import type { SourceRow } from "../rows";
import { createFakeConnector, fakeContext } from "../testing";
import { discoverSource } from "./discover";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const T1 = "2026-11-10T09:00:00.000Z";

const source = (id: string): SourceRow => ({
  id,
  pluginId: "fake",
  name: id,
  root: "/fake",
  parserVersion: "fake-1",
  diagnostic: null,
  lastSuccessAt: null,
});

const found = (externalId: string, projectPath: string, lastActivityAt: string | null = T1, sizeBytes = 10): DiscoveredSession => ({
  externalId,
  projectPath,
  title: externalId,
  lastActivityAt,
  sizeBytes,
  locator: `loc-${externalId}`,
});

async function setup(sessions: DiscoveredSession[] = []) {
  const repo = createMemoryRepository();
  await repo.write((tx) => tx.put("sources", source("src-1")));
  const conn = createFakeConnector({ sessions });
  return { repo, src: source("src-1"), conn, ctx: fakeContext(NOW) };
}

function first<T>(rows: T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error("expected a row");
  return row;
}

describe("discoverSource", () => {
  test("discovery does not store messages", async () => {
    const { repo, src, ctx } = await setup([found("s1", "/work/app")]);
    const conn = createFakeConnector({
      sessions: [found("s1", "/work/app")],
      data: { "loc-s1": { messages: [{ externalId: "m1", role: "user", order: 1, text: "hi", eventAt: null }] } },
    });
    await discoverSource(repo, src, conn, ctx, NOW);
    const dump = await repo.dump();
    expect(dump.messages).toEqual([]);
    expect(conn.readCalls).toBe(0);
    expect(dump.sessions).toHaveLength(1);
  });

  test("new project stays unselected and carries a recent-activity recommendation", async () => {
    const { repo, src, conn, ctx } = await setup([found("s1", "/work/app", T1, 10), found("s2", "/work/app", "2026-11-10T12:00:00.000Z", 5)]);
    const result = await discoverSource(repo, src, conn, ctx, NOW);
    const dump = await repo.dump();
    const project = first(dump.projects);
    expect(result.newProjectIds).toEqual([project.id]);
    expect(project).toMatchObject({ displayName: "app", canonicalPath: "/work/app", selected: false, isNew: true });
    expect(project.recommendation).toEqual({
      reason: "recent_activity",
      sourceId: "src-1",
      lastActivityAt: "2026-11-10T12:00:00.000Z",
      sizeBytes: 15,
    });
  });

  test("same name in two sources gives two projects", async () => {
    const { repo, conn, ctx } = await setup([found("a", "/work/app")]);
    await repo.write((tx) => tx.put("sources", source("src-2")));
    await discoverSource(repo, source("src-1"), conn, ctx, NOW);
    await discoverSource(repo, source("src-2"), conn, ctx, NOW);
    const dump = await repo.dump();
    expect(dump.projects).toHaveLength(2);
    expect(dump.projects.flatMap((p) => p.mappings.map((m) => m.sourceId)).sort()).toEqual(["src-1", "src-2"]);
    expect(dump.sessions).toHaveLength(2);
  });

  test("missing session is marked, not deleted, and clears when it returns", async () => {
    const { repo, src, conn, ctx } = await setup([found("s1", "/work/app"), found("s2", "/work/app")]);
    await discoverSource(repo, src, conn, ctx, NOW);
    conn.sessions = [found("s1", "/work/app")];
    const result = await discoverSource(repo, src, conn, ctx, NOW);
    const gone = (await repo.dump()).sessions.find((s) => s.externalId === "s2");
    expect(gone?.missingAt).toBe(NOW.toISOString());
    expect((await repo.dump()).sessions).toHaveLength(2);
    expect(result.newProjectIds).toEqual([]);

    conn.sessions = [found("s1", "/work/app"), found("s2", "/work/app")];
    await discoverSource(repo, src, conn, ctx, NOW);
    expect((await repo.dump()).sessions.every((s) => s.missingAt === null)).toBe(true);
  });

  test("byte-size shrink resets the cursor without deleting imported history", async () => {
    const { repo, src, conn, ctx } = await setup([found("s1", "/work/app", T1, 16)]);
    await discoverSource(repo, src, conn, ctx, NOW);
    const id = first((await repo.dump()).sessions).id;
    await repo.write(async (tx) => {
      const row = await tx.get("sessions", id);
      if (!row) throw new Error("session missing");
      await tx.put("sessions", { ...row, cursor: "12", processedThroughOrder: 10 });
    });
    conn.sessions = [found("s1", "/work/app", T1, 4)];
    await discoverSource(repo, src, conn, ctx, NOW);
    expect(await repo.read((tx) => tx.get("sessions", id))).toMatchObject({ cursor: null, processedThroughOrder: 10, sizeBytes: 4 });
  });

  test("an unavailable source records its diagnostic and marks nothing missing", async () => {
    const { repo, src, conn, ctx } = await setup([found("s1", "/work/app")]);
    await discoverSource(repo, src, conn, ctx, NOW);
    conn.diagnostic = { status: "not_found", message: "каталог не найден", expected: "~/.claude/projects" };
    conn.sessions = [];
    const discoverCallsBefore = conn.discoverCalls;
    const result = await discoverSource(repo, src, conn, ctx, NOW);
    const dump = await repo.dump();
    expect(result).toEqual({ newProjectIds: [] });
    expect(conn.discoverCalls).toBe(discoverCallsBefore);
    expect(first(dump.sessions).missingAt).toBeNull();
    expect(first(dump.sources).diagnostic).toEqual(conn.diagnostic);
  });
});
