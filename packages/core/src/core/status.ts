import type { CoreStatus, JobState } from "@second-brain/plugin-sdk";
import type { JobRow } from "../rows";

export const JOB_STATES = ["queued", "running", "succeeded", "retry_wait", "failed", "cancelled"] as const satisfies readonly JobState[];

// Counts come from the repository; only the jobs that carry errors or the last import are loaded.
export interface StatusSnapshot {
  jobCounts: Record<JobState, number>;
  jobCountsByType: CoreStatus["jobCountsByType"];
  blockedCount: number;
  counts: { projects: number; sessions: number; messages: number; cards: number };
  errorJobs: JobRow[]; // failed and retry_wait
  importJobs: JobRow[]; // import jobs in state succeeded
  sourceSuccessAt: (string | null)[]; // sources.lastSuccessAt: a sync that finds nothing new still counts
}

// JOB-05: counts by state, blocked jobs, the last successful import and the latest five failures.
export function buildStatus(
  snap: StatusSnapshot,
  env: { paused: boolean; providerConfigured: boolean },
): CoreStatus {
  const lastErrors = snap.errorJobs
    .flatMap((j) =>
      j.error ? [{ jobId: j.id, code: j.error.code, message: j.error.message, at: j.updatedAt }] : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);
  const times = [...snap.importJobs.map((j) => j.updatedAt), ...snap.sourceSuccessAt.filter((t): t is string => t !== null)];
  const lastImportAt = times.reduce<string | null>((best, t) => (best === null || t > best ? t : best), null);
  return {
    paused: env.paused,
    providerConfigured: env.providerConfigured,
    jobCounts: snap.jobCounts,
    jobCountsByType: snap.jobCountsByType,
    blockedCount: snap.blockedCount,
    lastImportAt,
    lastErrors,
    counts: snap.counts,
  };
}
