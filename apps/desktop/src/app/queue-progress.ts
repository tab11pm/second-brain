import type { CoreStatus, JobState } from "@second-brain/plugin-sdk";

// Jobs that can move now: running ones plus queued ones not blocked by a missing model or exhausted budget.
export function progressingJobs(status: CoreStatus): number {
  return status.jobCounts.running + status.jobCounts.queued - status.blockedCount;
}

// A stage's jobs that are still to count: every state except cancelled. The Status screen and the menu bars share it.
export function stageTotal(counts: Record<JobState, number>): number {
  return counts.queued + counts.running + counts.succeeded + counts.retry_wait + counts.failed;
}
