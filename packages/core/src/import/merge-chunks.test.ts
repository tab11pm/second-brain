import { describe, expect, test } from "vitest";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { CardRow, ChunkRow, JobRow, MessageRow } from "../rows";
import { NOW_ISO, card, message, project, session } from "../testing/core-fixtures";
import { mergePendingChunks } from "./merge-chunks";
import { newJob } from "./schedule";

const NOW = new Date(NOW_ISO);
const TEN = "0123456789";

function chunk(id: string, sessionId: string, refs: ChunkRow["refs"]): ChunkRow {
  return { id, sessionId, refs, inputHash: "h", chunkingVersion: "1", generation: 1 };
}

function jobFor(chunkId: string, sessionId: string, state: JobRow["state"] = "queued", createdAt = NOW_ISO): JobRow {
  return { ...newJob("card", `card:${chunkId}`, { chunkId, sessionId }, "p1", createdAt), state };
}

async function repoWith(o: { messages: MessageRow[]; chunks: ChunkRow[]; jobs: JobRow[]; cards?: CardRow[]; sessions?: string[] }): Promise<Repository> {
  const repo = createMemoryRepository();
  await repo.write(async (tx) => {
    await tx.put("projects", project("p1", "/work/a", "src1"));
    for (const id of o.sessions ?? ["s1"]) await tx.put("sessions", session(id, "p1"));
    for (const m of o.messages) await tx.put("messages", m);
    for (const c of o.chunks) await tx.put("chunks", c);
    for (const j of o.jobs) await tx.put("jobs", j);
    for (const c of o.cards ?? []) await tx.put("cards", c);
  });
  return repo;
}

// Session s1: messages m1..m3 of ten characters, one chunk each, each with a queued job.
const THREE = {
  messages: [message("m1", "s1", 0, TEN), message("m2", "s1", 1, TEN), message("m3", "s1", 2, TEN)],
  chunks: [
    chunk("c1", "s1", [{ messageId: "m1", start: 0, end: 10 }]),
    chunk("c2", "s1", [{ messageId: "m2", start: 0, end: 10 }]),
    chunk("c3", "s1", [{ messageId: "m3", start: 0, end: 10 }]),
  ],
  jobs: [jobFor("c1", "s1"), jobFor("c2", "s1"), jobFor("c3", "s1")],
};

describe("mergePendingChunks", () => {
  test("adjacent pending chunks become one chunk with one job", async () => {
    const repo = await repoWith(THREE);
    const created = await mergePendingChunks(repo, 100, NOW);
    const { chunks, jobs } = await repo.dump();
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.refs.map((r) => r.messageId)).toEqual(["m1", "m2", "m3"]);
    expect(jobs).toEqual([expect.objectContaining({ id: created[0], state: "queued", payload: { chunkId: chunks[0]!.id, sessionId: "s1" } })]);
    expect(await mergePendingChunks(repo, 100, NOW)).toEqual([]);
  });

  test("chunks with cards stay and split the run", async () => {
    const repo = await repoWith({ ...THREE, cards: [card("k2", "c2", "Done")] });
    const before = await repo.dump();
    expect(await mergePendingChunks(repo, 100, NOW)).toEqual([]);
    expect(await repo.dump()).toEqual(before);
  });

  test("a running job's chunk is not touched", async () => {
    const repo = await repoWith({ ...THREE, jobs: [jobFor("c1", "s1"), jobFor("c2", "s1", "running"), jobFor("c3", "s1")] });
    expect(await mergePendingChunks(repo, 100, NOW)).toEqual([]);
    expect((await repo.dump()).chunks.map((c) => c.id).sort()).toEqual(["c1", "c2", "c3"]);
  });

  test("finished and cancelled chunks are not queued again", async () => {
    const repo = await repoWith({ ...THREE, jobs: [jobFor("c1", "s1"), jobFor("c2", "s1", "succeeded"), jobFor("c3", "s1", "cancelled")] });
    expect(await mergePendingChunks(repo, 100, NOW)).toEqual([]);
    expect((await repo.dump()).jobs.map((j) => j.state).sort()).toEqual(["cancelled", "queued", "succeeded"]);
  });

  test("the size limit is respected", async () => {
    const repo = await repoWith(THREE);
    const created = await mergePendingChunks(repo, 20, NOW);
    const { chunks } = await repo.dump();
    expect(created).toHaveLength(1);
    expect(chunks.map((c) => c.refs.reduce((n, r) => n + r.end - r.start, 0)).sort((a, b) => a - b)).toEqual([10, 20]);
  });

  test("pieces of one long message join into one ref", async () => {
    const repo = await repoWith({
      messages: [message("m1", "s1", 0, `${TEN}${TEN}`)],
      chunks: [chunk("c1", "s1", [{ messageId: "m1", start: 0, end: 10 }]), chunk("c2", "s1", [{ messageId: "m1", start: 10, end: 20 }])],
      jobs: [jobFor("c1", "s1"), jobFor("c2", "s1")],
    });
    await mergePendingChunks(repo, 100, NOW);
    expect((await repo.dump()).chunks[0]!.refs).toEqual([{ messageId: "m1", start: 0, end: 20 }]);
  });

  test("sessions are not mixed", async () => {
    const repo = await repoWith({
      messages: [message("a1", "s1", 0, TEN), message("a2", "s1", 1, TEN), message("b1", "s2", 0, TEN), message("b2", "s2", 1, TEN)],
      chunks: [
        chunk("ca1", "s1", [{ messageId: "a1", start: 0, end: 10 }]),
        chunk("ca2", "s1", [{ messageId: "a2", start: 0, end: 10 }]),
        chunk("cb1", "s2", [{ messageId: "b1", start: 0, end: 10 }]),
        chunk("cb2", "s2", [{ messageId: "b2", start: 0, end: 10 }]),
      ],
      jobs: [jobFor("ca1", "s1"), jobFor("ca2", "s1"), jobFor("cb1", "s2"), jobFor("cb2", "s2")],
      sessions: ["s1", "s2"],
    });
    expect(await mergePendingChunks(repo, 100, NOW)).toHaveLength(2);
    const { chunks } = await repo.dump();
    expect(chunks.map((c) => c.refs.map((r) => r.messageId)).sort()).toEqual([["a1", "a2"], ["b1", "b2"]]);
    expect(chunks.map((c) => c.sessionId).sort()).toEqual(["s1", "s2"]);
  });

  test("sessions without two pending chunks are not read", async () => {
    const repo = await repoWith({
      messages: [
        ...THREE.messages,
        message("d1", "s2", 0, TEN),
        message("d2", "s2", 1, TEN),
        message("e1", "s3", 0, TEN),
        message("e2", "s3", 1, TEN),
      ],
      chunks: [
        ...THREE.chunks,
        chunk("d1", "s2", [{ messageId: "d1", start: 0, end: 10 }]),
        chunk("d2", "s2", [{ messageId: "d2", start: 0, end: 10 }]),
        chunk("e1", "s3", [{ messageId: "e1", start: 0, end: 10 }]),
        chunk("e2", "s3", [{ messageId: "e2", start: 0, end: 10 }]),
      ],
      jobs: [...THREE.jobs, jobFor("d1", "s2"), jobFor("d2", "s2", "succeeded"), jobFor("e1", "s3"), jobFor("e2", "s3", "running")],
      sessions: ["s1", "s2", "s3"],
    });
    const chunkReads: string[] = [];
    const messageReads: string[] = [];
    const counting: Repository = {
      ...repo,
      read: (fn) =>
        repo.read((tx) =>
          fn({
            ...tx,
            all: (store, where) => {
              const sessionId = (where as { sessionId?: string } | undefined)?.sessionId;
              if (store === "chunks" && sessionId !== undefined) chunkReads.push(sessionId);
              return tx.all(store, where);
            },
            get: (store, id) => {
              if (store === "messages") messageReads.push(id);
              return tx.get(store, id);
            },
          }),
        ),
    };
    expect(await mergePendingChunks(counting, 100, NOW)).toHaveLength(1);
    expect(chunkReads).toEqual(["s1"]);
    expect(messageReads.every((id) => ["m1", "m2", "m3"].includes(id))).toBe(true);
  });

  test("a job that starts between the plan and the write is left alone", async () => {
    const repo = await repoWith(THREE);
    let racing = true;
    const withRace: Repository = {
      ...repo,
      write: (fn) => {
        if (!racing) return repo.write(fn);
        racing = false;
        return repo.write((tx) => tx.put("jobs", { ...THREE.jobs[1]!, state: "running" })).then(() => repo.write(fn));
      },
    };
    expect(await mergePendingChunks(withRace, 100, NOW)).toEqual([]);
    const { chunks, jobs } = await repo.dump();
    expect(chunks.map((c) => c.id).sort()).toEqual(["c1", "c2", "c3"]);
    expect(jobs.find((j) => j.payload.chunkId === "c2")).toMatchObject({ state: "running" });
    expect(jobs.filter((j) => j.state === "queued").map((j) => j.payload.chunkId).sort()).toEqual(["c1", "c3"]);
  });
});
