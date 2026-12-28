import { beforeEach, describe, expect, test } from "vitest";
import type { Repository } from "../repository";
import { STORE_NAMES, type ProjectRow, type SessionRow, type SettingRow } from "../rows";

type Dump = Awaited<ReturnType<Repository["dump"]>>;

function project(id: string, over: Partial<ProjectRow> = {}): ProjectRow {
  return {
    id,
    displayName: `Project ${id}`,
    canonicalPath: null,
    mappings: [],
    selected: false,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: true,
    createdAt: "2026-11-11T00:00:00.000Z",
    ...over,
  };
}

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

function setting(id: string, value: unknown): SettingRow {
  return { id, value };
}

export function runRepositoryContract(name: string, make: () => Promise<Repository>): void {
  describe(name, () => {
    let repo: Repository;
    beforeEach(async () => {
      repo = await make();
    });

    test("put then get", async () => {
      const p = project("p-1");
      await repo.write((tx) => tx.put("projects", p));
      expect(await repo.read((tx) => tx.get("projects", "p-1"))).toEqual(p);
    });

    test("stored rows are copies: mutating the put input or a returned row changes nothing", async () => {
      const row = setting("queue", { paused: false });
      await repo.write((tx) => tx.put("settings", row));
      row.value = { paused: true };
      const got = await repo.read((tx) => tx.get("settings", "queue"));
      expect(got).toEqual(setting("queue", { paused: false }));
      if (got) got.value = "mutated";
      expect(await repo.read((tx) => tx.get("settings", "queue"))).toEqual(
        setting("queue", { paused: false }),
      );
    });

    test("all with where filters by equality", async () => {
      await repo.write(async (tx) => {
        await tx.put("sessions", session("s-1", { sourceId: "a", projectId: "p-1" }));
        await tx.put("sessions", session("s-2", { sourceId: "a", projectId: "p-2" }));
        await tx.put("sessions", session("s-3", { sourceId: "b", projectId: "p-1" }));
      });
      const found = await repo.read((tx) => tx.all("sessions", { sourceId: "a", projectId: "p-1" }));
      expect(found.map((s) => s.id)).toEqual(["s-1"]);
      expect(await repo.read((tx) => tx.all("sessions"))).toHaveLength(3);
    });

    test("all distinguishes null and missing JSON fields", async () => {
      await repo.write(async (tx) => {
        await tx.put("projects", project("p-1", { canonicalPath: null }));
      });
      expect((await repo.read((tx) => tx.all("projects", { canonicalPath: null }))).map((row) => row.id)).toEqual(["p-1"]);
      expect(await repo.read((tx) => tx.all("projects", { canonicalPath: undefined }))).toEqual([]);
    });

    test("all distinguishes scalar JSON values by strict equality", async () => {
      await repo.write(async (tx) => {
        await tx.put("settings", setting("bool", true));
        await tx.put("settings", setting("number", 1));
        await tx.put("settings", setting("string", "1"));
        await tx.put("settings", setting("null", null));
      });
      for (const [value, id] of [[true, "bool"], [1, "number"], ["1", "string"], [null, "null"]] as const) {
        expect((await repo.read((tx) => tx.all("settings", { value }))).map((row) => row.id)).toEqual([id]);
      }
    });

    test("count matches all with the same filter", async () => {
      await repo.write(async (tx) => {
        await tx.put("sessions", session("s-1", { sourceId: "a", projectId: "p-1" }));
        await tx.put("sessions", session("s-2", { sourceId: "a", projectId: "p-2" }));
        await tx.put("sessions", session("s-3", { sourceId: "b", projectId: "p-1" }));
        await tx.put("settings", setting("bool", true));
        await tx.put("settings", setting("number", 1));
      });
      expect(await repo.read((tx) => tx.count("sessions"))).toBe(3);
      expect(await repo.read((tx) => tx.count("sessions", { sourceId: "a" }))).toBe(2);
      expect(await repo.read((tx) => tx.count("sessions", { sourceId: "a", projectId: "p-1" }))).toBe(1);
      expect(await repo.read((tx) => tx.count("sessions", { sourceId: "none" }))).toBe(0);
      expect(await repo.read((tx) => tx.count("settings", { value: true }))).toBe(1);
      expect(await repo.read((tx) => tx.count("settings", { value: 1 }))).toBe(1);
      expect(await repo.read((tx) => tx.count("settings", { value: null }))).toBe(0);
    });

    test("write returns the callback result", async () => {
      expect(await repo.write(async () => 42)).toBe(42);
    });

    test("write that throws leaves no changes", async () => {
      await expect(
        repo.write(async (tx) => {
          await tx.put("projects", project("p-1"));
          throw new Error("boom");
        }),
      ).rejects.toThrow("boom");
      expect(await repo.read((tx) => tx.get("projects", "p-1"))).toBeUndefined();
    });

    test("concurrent writes do not lose updates", async () => {
      await Promise.all([
        repo.write((tx) => tx.put("projects", project("p-1"))),
        repo.write((tx) => tx.put("projects", project("p-2"))),
      ]);
      expect((await repo.dump()).projects.map((p) => p.id).sort()).toEqual(["p-1", "p-2"]);
    });

    test("replaceAll replaces every store", async () => {
      await repo.write(async (tx) => {
        await tx.put("projects", project("old"));
        await tx.put("settings", setting("queue", { paused: true }));
      });
      await repo.replaceAll({ ...emptyDump(), projects: [project("new")] });
      const dump = await repo.dump();
      expect(dump.projects.map((p) => p.id)).toEqual(["new"]);
      expect(dump.settings).toEqual([]);
    });

    test("replaceAll treats a store missing from data as empty", async () => {
      await repo.write((tx) => tx.put("settings", setting("queue", { paused: true })));
      await repo.replaceAll({ projects: [project("p-1")] } as Dump);
      expect((await repo.dump()).settings).toEqual([]);
    });

    test("replaceAll keeps the last row when ids repeat", async () => {
      await repo.replaceAll({ projects: [project("p-1", { displayName: "first" }), project("p-1", { displayName: "last" })] } as Dump);
      expect(await repo.read((tx) => tx.get("projects", "p-1"))).toEqual(project("p-1", { displayName: "last" }));
    });

    test("dump returns all stores", async () => {
      await repo.write((tx) => tx.put("projects", project("p-1")));
      const dump = await repo.dump();
      expect(Object.keys(dump).sort()).toEqual([...STORE_NAMES].sort());
      expect(dump.projects.map((p) => p.id)).toEqual(["p-1"]);
      expect(dump.sessions).toEqual([]);
    });
  });
}

function emptyDump(): Dump {
  return {
    projects: [],
    sources: [],
    sessions: [],
    messages: [],
    chunks: [],
    cards: [],
    atoms: [],
    jobs: [],
    plugins: [],
    pluginData: [],
    tombstones: [],
    usage: [],
    settings: [],
  };
}
