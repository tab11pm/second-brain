import type { ReadTx, Repository } from "../repository";
import type { JobRow, SessionRow } from "../rows";

export const DEFAULT_SYNC_INTERVAL_MS = 15 * 60_000;

// A job in these states still owns its deduplication key; a failed one waits for the user's retry.
const OPEN_STATES: JobRow["state"][] = ["queued", "running", "retry_wait", "failed"];

export async function openJobKeys(tx: ReadTx, type: JobRow["type"]): Promise<Set<string>> {
  const jobs = await tx.all("jobs", { type });
  return new Set(jobs.filter((j) => OPEN_STATES.includes(j.state)).map((j) => j.deduplicationKey));
}

// Point check for one deduplication key, so a page does not load every job of the type.
export async function hasOpenJob(tx: ReadTx, deduplicationKey: string): Promise<boolean> {
  return (await tx.all("jobs", { deduplicationKey })).some((j) => OPEN_STATES.includes(j.state));
}

export function newJob(
  type: JobRow["type"],
  deduplicationKey: string,
  payload: Record<string, string>,
  projectId: string,
  at: string,
): JobRow {
  return {
    id: crypto.randomUUID(),
    type,
    deduplicationKey,
    payload,
    state: "queued",
    attempts: 0,
    nextAttemptAt: null,
    leaseUntil: null,
    blockedReason: null,
    error: null,
    projectId,
    createdAt: at,
    updatedAt: at,
  };
}

// The sessions the user has selected for import (ING-01, ING-04). enqueueImports and estimateImport both use it.
export async function eligibleSessions(tx: ReadTx, opts: { sourceId?: string } = {}): Promise<SessionRow[]> {
  const projects = new Map((await tx.all("projects", { selected: true })).map((p) => [p.id, p]));
  const sourcesById = new Map((await tx.all("sources")).map((source) => [source.id, source]));
  const tombstones = new Set((await tx.all("tombstones")).map((t) => `${t.sourceId}\n${t.externalId}`));
  const out: SessionRow[] = [];
  for (const s of await tx.all("sessions")) {
    const project = projects.get(s.projectId);
    if (!project) continue;
    const source = sourcesById.get(s.sourceId);
    if (source && source.root === "") continue;
    if (opts.sourceId !== undefined && s.sourceId !== opts.sourceId) continue;
    if (s.missingAt !== null) continue;
    if (project.importFrom !== null && s.lastActivityAt !== null && s.lastActivityAt < project.importFrom) continue;
    if (project.exclusions.includes(s.externalId) || tombstones.has(`${s.sourceId}\n${s.externalId}`)) continue;
    out.push(s);
  }
  return out;
}

// Creates an import job for each eligible session that has no open one; returns how many were created.
export async function enqueueImports(repo: Repository, now: Date, opts: { sourceId?: string } = {}): Promise<number> {
  const at = now.toISOString();
  return repo.write(async (tx) => {
    const open = await openJobKeys(tx, "import");
    let created = 0;
    for (const s of await eligibleSessions(tx, opts)) {
      const key = `import:${s.id}`;
      if (open.has(key)) continue;
      await tx.put("jobs", newJob("import", key, { sessionId: s.id }, s.projectId, at));
      open.add(key);
      created += 1;
    }
    return created;
  });
}

// One run after a long sleep: never a catch-up of the missed intervals (ING-01).
export function nextSyncAt(lastRunAt: Date, intervalMs: number, now: Date): Date {
  return new Date(Math.max(lastRunAt.getTime() + intervalMs, now.getTime()));
}
