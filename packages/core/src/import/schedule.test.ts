import type { DiscoveredSession } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { JobRow, ProjectRow, SourceRow } from "../rows";
import { createFakeConnector, fakeContext } from "../testing";
import { discoverSource } from "./discover";
import { DEFAULT_SYNC_INTERVAL_MS, enqueueImports, newJob, nextSyncAt, staleFinishedImports } from "./schedule";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const SOURCE: SourceRow = { id: "src-1", pluginId: "fake", name: "Fake", root: "/fake", parserVersion: "fake-1", diagnostic: null, lastSuccessAt: null };

const found = (externalId: string, lastActivityAt: string | null): DiscoveredSession => ({
  externalId,
  projectPath: "/work/app",
  title: externalId,
  lastActivityAt,
  sizeBytes: 1,
  locator: `loc-${externalId}`,
});

// Discovers the sessions, leaving the project unselected.
async function setup(sessions: DiscoveredSession[]): Promise<Repository> {
  const repo = createMemoryRepository();
  await repo.write((tx) => tx.put("sources", SOURCE));
  await discoverSource(repo, SOURCE, createFakeConnector({ sessions }), fakeContext(NOW), NOW);
  return repo;
}

async function select(repo: Repository, patch: Partial<ProjectRow> = {}): Promise<void> {
  await repo.write(async (tx) => {
    for (const p of await tx.all("projects")) await tx.put("projects", { ...p, selected: true, ...patch });
  });
}

describe("enqueueImports", () => {
  test("excluded and tombstoned sessions are not enqueued", async () => {
    const repo = await setup([found("s1", null), found("s2", null), found("s3", null)]);
    await select(repo, { exclusions: ["s2"] });
    await repo.write((tx) =>
      tx.put("tombstones", { id: "t1", scope: "session", sourceId: "src-1", externalId: "s3", reason: "removed", createdAt: NOW.toISOString() }),
    );
    expect(await enqueueImports(repo, NOW)).toBe(1);
    const dump = await repo.dump();
    const s1 = dump.sessions.find((s) => s.externalId === "s1");
    expect(dump.jobs.map((j) => j.deduplicationKey)).toEqual([`import:${s1?.id}`]);
  });

  test("duplicate enqueue is deduplicated; failed blocks, succeeded does not", async () => {
    const repo = await setup([found("s1", null)]);
    await select(repo);
    expect(await enqueueImports(repo, NOW)).toBe(1);
    expect(await enqueueImports(repo, NOW)).toBe(0);

    await repo.write(async (tx) => {
      for (const j of await tx.all("jobs")) await tx.put("jobs", { ...j, state: "failed" });
    });
    expect(await enqueueImports(repo, NOW)).toBe(0);

    await repo.write(async (tx) => {
      for (const j of await tx.all("jobs")) await tx.put("jobs", { ...j, state: "succeeded" });
    });
    // Nothing was imported, so the finished job does not count as current: the new one replaces it.
    expect(await enqueueImports(repo, NOW)).toBe(1);
    expect((await repo.dump()).jobs).toHaveLength(1);
  });

  test("extending the period enqueues older sessions", async () => {
    const repo = await setup([found("new", "2026-06-10T00:00:00.000Z"), found("old", "2025-01-01T00:00:00.000Z")]);
    await select(repo, { importFrom: "2026-01-01T00:00:00.000Z" });
    expect(await enqueueImports(repo, NOW)).toBe(1);
    await select(repo, { importFrom: "2024-01-01T00:00:00.000Z" });
    expect(await enqueueImports(repo, NOW)).toBe(1);
    expect((await repo.dump()).jobs).toHaveLength(2);
  });

  test("missing sessions and unselected projects are not enqueued", async () => {
    const repo = await setup([found("s1", null)]);
    expect(await enqueueImports(repo, NOW)).toBe(0);
    await select(repo);
    await repo.write(async (tx) => {
      for (const s of await tx.all("sessions")) await tx.put("sessions", { ...s, missingAt: NOW.toISOString() });
    });
    expect(await enqueueImports(repo, NOW)).toBe(0);
  });

  test("restored sources with no remapped root are not enqueued", async () => {
    const repo = await setup([found("s1", null)]);
    await select(repo);
    await repo.write((tx) => tx.put("sources", { ...SOURCE, root: "" }));
    expect(await enqueueImports(repo, NOW)).toBe(0);
  });
});

describe("staleFinishedImports", () => {
  const job = (id: string, key: string, state: JobRow["state"], createdAt: string): JobRow =>
    ({ ...newJob("import", key, {}, "p1", createdAt), id, state });

  test("keeps the newest finished job per session, and none while the session has an open one", () => {
    const stale = staleFinishedImports([
      job("a-old", "import:a", "succeeded", "2026-11-10T00:00:00.000Z"),
      job("a-new", "import:a", "succeeded", "2026-11-11T00:00:00.000Z"),
      job("b-open", "import:b", "queued", "2026-11-09T00:00:00.000Z"),
      job("b-done", "import:b", "succeeded", "2026-11-10T00:00:00.000Z"),
      job("c-only", "import:c", "cancelled", "2026-11-10T00:00:00.000Z"),
    ]);
    expect(stale.sort()).toEqual(["a-old", "b-done"]);
  });
});

describe("nextSyncAt", () => {
  test("waits one interval from the last run", () => {
    const next = nextSyncAt(new Date("2026-11-11T10:00:00.000Z"), DEFAULT_SYNC_INTERVAL_MS, new Date("2026-11-11T10:05:00.000Z"));
    expect(next.toISOString()).toBe("2026-11-11T10:15:00.000Z");
  });

  test("after a long sleep returns now, without catch-up runs", () => {
    const next = nextSyncAt(new Date("2026-11-01T10:00:00.000Z"), DEFAULT_SYNC_INTERVAL_MS, NOW);
    expect(next).toEqual(NOW);
  });
});
