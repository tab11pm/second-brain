import type { DiscoveredSession, SourceMessage } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createCore, type Core } from "../create-core";
import { newJob } from "../import/schedule";
import type { Repository } from "../repository";
import type { JobRow, SessionRow } from "../rows";
import { setup } from "./core-fixtures";
import { createFakeConnector, type FakeConnector, type FakeSessionData } from "./fake-connector";

// Import scheduling end to end (ING-01, ING-02): a sync queues only what is new or changed, one finished import job per session.
// The same expectations run against every repository.

export const T0 = "2026-11-11T10:00:00.000Z";
export const SESSIONS = 388;
// Most cases need a few sessions; a drained import costs a tick each, so the 388 case is the only big one.
const FEW = 12;

const message = (i: number, text = `text ${i}`): SourceMessage => ({ externalId: `m${i}`, role: "user", order: i, text, eventAt: T0 });

export function fixture(count = SESSIONS, stamps = true): { sessions: DiscoveredSession[]; data: Record<string, FakeSessionData> } {
  const sessions: DiscoveredSession[] = [];
  const data: Record<string, FakeSessionData> = {};
  for (let i = 0; i < count; i += 1) {
    const locator = `loc-${i}`;
    sessions.push({
      externalId: `e${i}`,
      projectPath: `/work/p${i % 4}`,
      title: `Session ${i}`,
      lastActivityAt: T0,
      sizeBytes: 100,
      ...(stamps ? { stamp: "100|t0" } : {}),
      locator,
    });
    data[locator] = { messages: [message(0, `s${i} a`), message(1, `s${i} b`)] };
  }
  return { sessions, data };
}

// A core on the repository with a clock the test can move forward.
export async function openImportCore(repo: Repository, connector: FakeConnector) {
  let clock = new Date(T0);
  const { deps } = setup({ repo, connector });
  const core = await createCore({ ...deps, now: () => new Date(clock) });
  return { core, advance: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

export async function selectAll(core: Core): Promise<void> {
  for (const p of await core.listProjects()) {
    await core.updateProjectSelection(p.id, { selected: true, importFrom: null, exclusions: [] });
  }
}

// Runs queued import jobs one at a time, as the queue does, until none is queued.
export async function drainImports(core: Core, repo: Repository): Promise<void> {
  for (let i = 0; i < 5000; i += 1) {
    const queued = await repo.read((tx) => tx.all("jobs", { type: "import", state: "queued" }));
    if (queued.length === 0) return;
    await core.tick("import");
  }
  throw new Error("import queue did not drain");
}

export const importJobs = (repo: Repository): Promise<JobRow[]> => repo.read((tx) => tx.all("jobs", { type: "import" }));

// Runs one sync and returns how many import jobs it created.
export async function syncCreated(core: Core, repo: Repository, opts?: { rescan?: boolean }): Promise<number> {
  const before = new Set((await importJobs(repo)).map((j) => j.id));
  await core.runSync(opts);
  return (await importJobs(repo)).filter((j) => !before.has(j.id)).length;
}

// The state the app reaches after its first full import: every session selected, imported once, queue empty.
export async function importedWorld(repo: Repository, stamps = true, count = FEW) {
  const { sessions, data } = fixture(count, stamps);
  const connector = createFakeConnector({ sessions, data });
  const world = await openImportCore(repo, connector);
  await world.core.runSync();
  await selectAll(world.core);
  await world.core.runSync();
  await drainImports(world.core, repo);
  return { ...world, connector, repo, count };
}

export function runImportSyncContract(name: string, make: () => Promise<Repository>): void {
  describe(`import sync (${name})`, () => {
    test("three syncs of 388 unchanged sessions queue each session once", async () => {
      const repo = await make();
      const { sessions, data } = fixture();
      const connector = createFakeConnector({ sessions, data });
      const { core } = await openImportCore(repo, connector);
      await core.runSync();
      await selectAll(core);
      expect(await syncCreated(core, repo)).toBe(SESSIONS);
      await drainImports(core, repo);
      expect(await syncCreated(core, repo)).toBe(0);
      expect(await syncCreated(core, repo)).toBe(0);
      expect(await importJobs(repo)).toHaveLength(SESSIONS);
    }, 180_000);

    test("one grown file queues exactly one job", async () => {
      const world = await importedWorld(await make());
      world.connector.data["loc-5"] = { messages: [...world.connector.data["loc-5"]!.messages, message(2)] };
      world.connector.sessions[5] = { ...world.connector.sessions[5]!, sizeBytes: 150, stamp: "150|t1" };
      expect(await syncCreated(world.core, world.repo)).toBe(1);
      await drainImports(world.core, world.repo);
      expect(await syncCreated(world.core, world.repo)).toBe(0);
    });

    test("the same size with a new mtime queues one job", async () => {
      const world = await importedWorld(await make());
      world.connector.sessions[6] = { ...world.connector.sessions[6]!, stamp: "100|t1" };
      expect(await syncCreated(world.core, world.repo)).toBe(1);
    });

    test("growth during an import is picked up by the next sync", async () => {
      const world = await importedWorld(await make());
      world.connector.sessions[7] = { ...world.connector.sessions[7]!, stamp: "100|t1" };
      expect(await syncCreated(world.core, world.repo)).toBe(1);
      const read = world.connector.readChanges;
      let grown = false;
      world.connector.readChanges = async (ctx, req, signal) => {
        if (!grown) {
          grown = true;
          world.connector.data["loc-7"] = { messages: [...world.connector.data["loc-7"]!.messages, message(2)] };
          world.connector.sessions[7] = { ...world.connector.sessions[7]!, sizeBytes: 150, stamp: "150|t2" };
        }
        return read(ctx, req, signal);
      };
      await drainImports(world.core, world.repo);
      expect(await syncCreated(world.core, world.repo)).toBe(1);
    });

    test("rows from before the stamp fields are checked once, then stay quiet", async () => {
      const world = await importedWorld(await make());
      await world.repo.write(async (tx) => {
        for (const s of await tx.all("sessions")) {
          const row: SessionRow = { ...s };
          delete row.stamp;
          delete row.importedStamp;
          await tx.put("sessions", row);
        }
      });
      expect(await syncCreated(world.core, world.repo)).toBe(world.count);
      await drainImports(world.core, world.repo);
      expect(await syncCreated(world.core, world.repo)).toBe(0);
    });

    test("rescan imports every session again, then stays quiet", async () => {
      const world = await importedWorld(await make());
      expect(await syncCreated(world.core, world.repo, { rescan: true })).toBe(world.count);
      await drainImports(world.core, world.repo);
      expect(await syncCreated(world.core, world.repo)).toBe(0);
    });

    test("a failed import is not marked imported; a cancelled one is queued at the next sync", async () => {
      const world = await importedWorld(await make());
      // The file changed format and is read from the start (cursor reset, as after a shrink), so the import fails.
      const [session9] = await world.repo.read((tx) => tx.all("sessions", { locator: "loc-9" }));
      await world.repo.write((tx) => tx.put("sessions", { ...session9!, cursor: null }));
      world.connector.data["loc-9"] = { ...world.connector.data["loc-9"]!, issues: [{ kind: "unknown_format", locator: "loc-9", detail: "bad" }] };
      world.connector.sessions[9] = { ...world.connector.sessions[9]!, stamp: "100|t2" };
      expect(await syncCreated(world.core, world.repo)).toBe(1);
      await drainImports(world.core, world.repo);
      const failed = (await importJobs(world.repo)).filter((j) => j.deduplicationKey === `import:${session9!.id}`);
      expect(failed.map((j) => j.state)).toEqual(["failed"]);
      expect(await syncCreated(world.core, world.repo)).toBe(0);

      world.connector.data["loc-9"] = { messages: world.connector.data["loc-9"]!.messages };
      await world.core.retryFailed();
      await drainImports(world.core, world.repo);
      expect(await syncCreated(world.core, world.repo)).toBe(0);

      world.connector.sessions[10] = { ...world.connector.sessions[10]!, stamp: "100|t3" };
      expect(await syncCreated(world.core, world.repo)).toBe(1);
      await world.repo.write(async (tx) => {
        for (const j of await tx.all("jobs", { type: "import", state: "queued" })) await tx.put("jobs", { ...j, state: "cancelled" });
      });
      expect(await syncCreated(world.core, world.repo)).toBe(1);
    });

    test("a connector without a stamp falls back to size and last activity", async () => {
      const repo = await make();
      const { sessions, data } = fixture(FEW, false);
      const connector = createFakeConnector({ sessions, data });
      const { core } = await openImportCore(repo, connector);
      await core.runSync();
      await selectAll(core);
      await core.runSync();
      await drainImports(core, repo);
      expect(await syncCreated(core, repo)).toBe(0);
      connector.sessions[3] = { ...connector.sessions[3]!, sizeBytes: 150 };
      expect(await syncCreated(core, repo)).toBe(1);
    });

    test("duplicate finished import jobs of a session are reduced to the newest", async () => {
      const world = await importedWorld(await make());
      const [session] = await world.repo.read((tx) => tx.all("sessions", { locator: "loc-0" }));
      const key = `import:${session!.id}`;
      const older = { ...newJob("import", key, { sessionId: session!.id }, session!.projectId, "2026-11-10T00:00:00.000Z"), state: "succeeded" as const };
      const newer = { ...newJob("import", key, { sessionId: session!.id }, session!.projectId, "2026-11-11T11:00:00.000Z"), state: "succeeded" as const };
      await world.repo.write(async (tx) => {
        await tx.put("jobs", older);
        await tx.put("jobs", newer);
      });
      expect(await syncCreated(world.core, world.repo)).toBe(0);
      const left = (await importJobs(world.repo)).filter((j) => j.deduplicationKey === key);
      expect(left.map((j) => j.id)).toEqual([newer.id]);
      expect(await importJobs(world.repo)).toHaveLength(world.count);
    });

    test("a sync that finds nothing new still moves the last import time", async () => {
      const world = await importedWorld(await make());
      world.advance(60 * 60_000);
      expect(await syncCreated(world.core, world.repo)).toBe(0);
      const status = await world.core.getStatus();
      expect(status.lastImportAt).toBe(new Date(Date.parse(T0) + 60 * 60_000).toISOString());
    });
  });
}
