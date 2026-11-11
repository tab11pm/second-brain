import type { CoreStatus, JobState } from "@second-brain/plugin-sdk";
import type { CardRow, JobRow, MessageRow, ProjectRow, SessionRow } from "../rows";

export interface StatusSnapshot {
  jobs: JobRow[];
  projects: ProjectRow[];
  sessions: SessionRow[];
  messages: MessageRow[];
  cards: CardRow[];
}

// JOB-05: counts by state, blocked jobs, the last successful import and the latest five failures.
export function buildStatus(
  snap: StatusSnapshot,
  env: { paused: boolean; providerConfigured: boolean },
): CoreStatus {
  const { jobs } = snap;
  const jobCounts = { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } satisfies Record<JobState, number>;
  for (const j of jobs) jobCounts[j.state] += 1;
  const lastErrors = jobs
    .flatMap((j) =>
      j.error && (j.state === "failed" || j.state === "retry_wait")
        ? [{ jobId: j.id, code: j.error.code, message: j.error.message, at: j.updatedAt }]
        : [],
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5);
  const lastImportAt = jobs
    .filter((j) => j.type === "import" && j.state === "succeeded")
    .reduce<string | null>((best, j) => (best === null || j.updatedAt > best ? j.updatedAt : best), null);
  return {
    paused: env.paused,
    providerConfigured: env.providerConfigured,
    jobCounts,
    blockedCount: jobs.filter((j) => j.state === "queued" && j.blockedReason !== null).length,
    lastImportAt,
    lastErrors,
    counts: {
      projects: snap.projects.length,
      sessions: snap.sessions.length,
      messages: snap.messages.length,
      cards: snap.cards.length,
    },
  };
}
