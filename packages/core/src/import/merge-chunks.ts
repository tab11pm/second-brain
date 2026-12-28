import { CHUNKING_VERSION, type ChunkRef } from "../prep/chunk";
import type { Repository, WriteTx } from "../repository";
import type { ChunkRow, JobRow, MessageRow } from "../rows";
import { refsHash } from "./import-session";
import { newJob } from "./schedule";

// Jobs that have not started: a chunk whose jobs are all in these states can still be merged.
const UNSTARTED: readonly JobRow["state"][] = ["queued", "retry_wait", "failed"];

// One merge the plan found: the chunks it replaces, their planned jobs, and the merged chunk's content.
interface Run {
  sessionId: string;
  projectId: string;
  members: ChunkRow[];
  jobIds: string[];
  createdAt: string;
  refs: ChunkRef[];
  inputHash: string;
}

const sizeOf = (c: ChunkRow) => c.refs.reduce((n, r) => n + r.end - r.start, 0);

// Nothing produced yet, every ref still points at a current message, and no job of the chunk has started.
function isPending(chunk: ChunkRow, cardChunkIds: Set<string>, messages: Map<string, MessageRow>, jobs: JobRow[]): boolean {
  if (chunk.refs.length === 0 || cardChunkIds.has(chunk.id)) return false;
  if (!chunk.refs.every((r) => messages.get(r.messageId)?.current === true)) return false;
  return jobs.length > 0 && jobs.every((j) => UNSTARTED.includes(j.state));
}

// Chunks in reading order: by the order of their first message, then by where that message starts.
function readingOrder(chunks: ChunkRow[], messages: Map<string, MessageRow>): ChunkRow[] {
  const at = (c: ChunkRow) => {
    const first = c.refs[0];
    return [messages.get(first?.messageId ?? "")?.order ?? Number.MAX_SAFE_INTEGER, first?.start ?? 0] as const;
  };
  return [...chunks].sort((a, b) => {
    const [ao, as] = at(a);
    const [bo, bs] = at(b);
    return ao - bo || as - bs;
  });
}

// Runs of adjacent pending chunks whose total size fits maxChars. A chunk that is not pending ends a run.
function mergeRuns(ordered: ChunkRow[], pending: Set<string>, maxChars: number): ChunkRow[][] {
  const runs: ChunkRow[][] = [];
  let run: ChunkRow[] = [];
  let total = 0;
  const flush = () => {
    if (run.length > 1) runs.push(run);
    run = [];
    total = 0;
  };
  for (const c of ordered) {
    if (!pending.has(c.id)) {
      flush();
      continue;
    }
    const size = sizeOf(c);
    if (run.length > 0 && total + size > maxChars) flush();
    run.push(c);
    total += size;
  }
  flush();
  return runs;
}

// Touching ranges of one message become one ref.
function joinRefs(chunks: ChunkRow[]): ChunkRef[] {
  const out: ChunkRef[] = [];
  for (const c of chunks) {
    for (const r of c.refs) {
      const last = out[out.length - 1];
      if (last && last.messageId === r.messageId && last.end === r.start) last.end = r.end;
      else out.push({ ...r });
    }
  }
  return out;
}

// Merges each session's adjacent pending chunks into one chunk with one card job. Returns the ids of the new jobs.
// Safe to run twice: a merged chunk has a card job only once it is queued, and then it is pending again only if
// its job is still unstarted, so the second run finds no run of two.
export async function mergePendingChunks(repo: Repository, maxChars: number, now: Date): Promise<string[]> {
  // One read of the card jobs says which sessions could merge at all; every other session is never read.
  const jobs = await repo.read((tx) => tx.all("jobs", { type: "card" }));
  const bySession = new Map<string, Map<string, JobRow[]>>();
  for (const job of jobs) {
    const { chunkId, sessionId } = job.payload;
    if (chunkId === undefined || sessionId === undefined) continue;
    const byChunk = bySession.get(sessionId) ?? new Map<string, JobRow[]>();
    byChunk.set(chunkId, [...(byChunk.get(chunkId) ?? []), job]);
    bySession.set(sessionId, byChunk);
  }

  const created: string[] = [];
  for (const [sessionId, byChunk] of bySession) {
    const unstarted = [...byChunk.values()].filter((js) => js.every((j) => UNSTARTED.includes(j.state))).length;
    if (unstarted < 2) continue;
    const runs = await planRuns(repo, sessionId, byChunk, maxChars);
    if (runs.length > 0) created.push(...(await applyRuns(repo, runs, now)));
  }
  return created;
}

// Reads one session's chunks and the messages and cards they touch, then plans its runs. Hashing happens here,
// outside any transaction.
async function planRuns(repo: Repository, sessionId: string, byChunk: Map<string, JobRow[]>, maxChars: number): Promise<Run[]> {
  const { chunks, messages, cardChunkIds } = await repo.read(async (tx) => {
    const chunks = await tx.all("chunks", { sessionId });
    const messages = new Map<string, MessageRow>();
    const cardChunkIds = new Set<string>();
    for (const chunk of chunks) {
      for (const r of chunk.refs) {
        if (messages.has(r.messageId)) continue;
        const message = await tx.get("messages", r.messageId);
        if (message) messages.set(message.id, message);
      }
      if (byChunk.has(chunk.id) && (await tx.all("cards", { chunkId: chunk.id })).length > 0) cardChunkIds.add(chunk.id);
    }
    return { chunks, messages, cardChunkIds };
  });
  if (chunks.length < 2) return [];

  const pending = new Set(chunks.filter((c) => isPending(c, cardChunkIds, messages, byChunk.get(c.id) ?? [])).map((c) => c.id));
  const textOf = (id: string): string => messages.get(id)?.maskedText ?? "";
  const runs = mergeRuns(readingOrder(chunks, messages), pending, maxChars);
  return Promise.all(
    runs.map(async (members) => {
      const refs = joinRefs(members);
      const jobs = members.flatMap((m) => byChunk.get(m.id) ?? []);
      return {
        sessionId,
        projectId: jobs[0]!.projectId,
        members,
        jobIds: jobs.map((j) => j.id),
        createdAt: jobs.map((j) => j.createdAt).sort((a, b) => a.localeCompare(b))[0]!,
        refs,
        inputHash: await refsHash(refs, textOf),
      };
    }),
  );
}

// One write per session. Each run is checked against the rows it was planned from, by keyed reads only; a run that
// changed since the plan is skipped.
async function applyRuns(repo: Repository, runs: Run[], now: Date): Promise<string[]> {
  return repo.write(async (tx) => {
    const ids: string[] = [];
    for (const run of runs) {
      if (!(await stillPlanned(tx, run))) continue;
      const id = crypto.randomUUID();
      await tx.put("chunks", { id, sessionId: run.sessionId, refs: run.refs, inputHash: run.inputHash, chunkingVersion: CHUNKING_VERSION, generation: 1 });
      for (const m of run.members) await tx.delete("chunks", m.id);
      for (const jobId of run.jobIds) await tx.delete("jobs", jobId);
      const job = { ...newJob("card", `card:${id}`, { chunkId: id, sessionId: run.sessionId }, run.projectId, run.createdAt), updatedAt: now.toISOString() };
      await tx.put("jobs", job);
      ids.push(job.id);
    }
    return ids;
  });
}

// The plan still holds when every chunk, message and job it read is as it was, and no card or job has appeared
// for the chunks since. A job that started meanwhile makes its chunk non-pending.
async function stillPlanned(tx: WriteTx, run: Run): Promise<boolean> {
  for (const m of run.members) {
    const chunk = await tx.get("chunks", m.id);
    if (!chunk || JSON.stringify(chunk.refs) !== JSON.stringify(m.refs)) return false;
    if ((await tx.all("cards", { chunkId: m.id })).length > 0) return false;
    if ((await tx.all("jobs", { deduplicationKey: `card:${m.id}` })).some((j) => !run.jobIds.includes(j.id))) return false;
    for (const r of m.refs) {
      if ((await tx.get("messages", r.messageId))?.current !== true) return false;
    }
  }
  for (const jobId of run.jobIds) {
    const job = await tx.get("jobs", jobId);
    if (!job || !UNSTARTED.includes(job.state)) return false;
  }
  return true;
}
