import type { ReadTx, Repository } from "../repository";
import type { JobRow, SessionRow } from "../rows";

export const DEFAULT_SYNC_INTERVAL_MS = 15 * 60_000;

// A job in these states still owns its deduplication key; a failed one waits for the user's retry.
const OPEN_STATES: JobRow["state"][] = ["queued", "running", "retry_wait", "failed"];
const PRUNE_BATCH = 500;

// What the source looked like when it was read: the connector's stamp, or size and last activity when it has none.
export function stampOf(s: { stamp?: string; sizeBytes: number; lastActivityAt: string | null }): string {
  return s.stamp ?? `${s.sizeBytes}|${s.lastActivityAt ?? ""}`;
}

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

// Creates an import job for each eligible session that changed since its last finished import and has no open job.
// Returns how many were created. A new job replaces the finished import jobs of its session (one per session).
export async function enqueueImports(repo: Repository, now: Date, opts: { sourceId?: string } = {}): Promise<number> {
  const at = now.toISOString();
  await pruneFinishedImports(repo);
  return repo.write(async (tx) => {
    const open = await openJobKeys(tx, "import");
    let created = 0;
    for (const s of await eligibleSessions(tx, opts)) {
      const key = `import:${s.id}`;
      if (open.has(key) || s.importedStamp === stampOf(s)) continue;
      for (const old of await tx.all("jobs", { deduplicationKey: key })) await tx.delete("jobs", old.id);
      await tx.put("jobs", newJob("import", key, { sessionId: s.id }, s.projectId, at));
      open.add(key);
      created += 1;
    }
    return created;
  });
}

// Keeps the newest finished import job per session (none while the session has an open one). Old installs grew
// one job per session per sync; this removes them in bounded writes, re-checking each job before it goes.
async function pruneFinishedImports(repo: Repository): Promise<void> {
  const stale = await repo.read(async (tx) => staleFinishedImports(await tx.all("jobs", { type: "import" })));
  for (let i = 0; i < stale.length; i += PRUNE_BATCH) {
    await repo.write(async (tx) => {
      for (const id of stale.slice(i, i + PRUNE_BATCH)) {
        const job = await tx.get("jobs", id);
        if (job && !OPEN_STATES.includes(job.state)) await tx.delete("jobs", id);
      }
    });
  }
}

export function staleFinishedImports(jobs: JobRow[]): string[] {
  const byKey = new Map<string, JobRow[]>();
  for (const j of jobs) {
    const group = byKey.get(j.deduplicationKey);
    if (group) group.push(j);
    else byKey.set(j.deduplicationKey, [j]);
  }
  const stale: string[] = [];
  for (const group of byKey.values()) {
    const keep = group.some((j) => OPEN_STATES.includes(j.state)) ? 0 : 1;
    const finished = group
      .filter((j) => !OPEN_STATES.includes(j.state))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    stale.push(...finished.slice(keep).map((j) => j.id));
  }
  return stale;
}

// One run after a long sleep: never a catch-up of the missed intervals (ING-01).
export function nextSyncAt(lastRunAt: Date, intervalMs: number, now: Date): Date {
  return new Date(Math.max(lastRunAt.getTime() + intervalMs, now.getTime()));
}
