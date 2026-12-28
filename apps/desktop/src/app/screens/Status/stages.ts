import type { JobDto, JobState } from "@second-brain/plugin-sdk";

export type StateCounts = Record<JobState, number>;

export type FailedGroup = { code: string; count: number; last: string; error: JobDto["error"] };

export type JobSummary = {
  // Per job type and state: the stage table rows.
  byType: Record<JobDto["type"], StateCounts>;
  totals: StateCounts;
  total: number;
  // Queued cards held back by a missing model, an exhausted budget or the subscription limit.
  blockedProvider: number;
  blockedBudget: number;
  blockedQuota: number;
  // Failed jobs grouped by error code, newest first.
  failedGroups: FailedGroup[];
  // The eight newest jobs by updatedAt.
  recent: JobDto[];
};

const RECENT = 8;

const emptyCounts = (): StateCounts => ({ queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 });

// One pass over every job (the queue can hold about 25 000), memoised by the caller.
export function summarize(jobs: JobDto[]): JobSummary {
  const byType = { import: emptyCounts(), card: emptyCounts() };
  const totals = emptyCounts();
  let blockedProvider = 0;
  let blockedBudget = 0;
  let blockedQuota = 0;
  const groups = new Map<string, FailedGroup>();
  for (const j of jobs) {
    byType[j.type][j.state] += 1;
    totals[j.state] += 1;
    if (j.type === "card" && j.state === "queued") {
      if (j.blockedReason === "provider_not_configured") blockedProvider += 1;
      else if (j.blockedReason === "budget_exhausted") blockedBudget += 1;
      else if (j.blockedReason === "quota_exhausted") blockedQuota += 1;
    }
    if (j.state === "failed") {
      const code = j.error?.code ?? "unknown";
      const g = groups.get(code);
      if (g) {
        g.count += 1;
        if (j.updatedAt > g.last) {
          g.last = j.updatedAt;
          g.error = j.error;
        }
      } else {
        groups.set(code, { code, count: 1, last: j.updatedAt, error: j.error });
      }
    }
  }
  const failedGroups = [...groups.values()].sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : 0));
  const recent = [...jobs].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, RECENT);
  return { byType, totals, total: jobs.length, blockedProvider, blockedBudget, blockedQuota, failedGroups, recent };
}
