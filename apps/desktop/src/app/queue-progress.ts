import type { CoreStatus } from "@second-brain/plugin-sdk";

// Jobs that can move now: running ones plus queued ones not blocked by a missing model or exhausted budget.
export function progressingJobs(status: CoreStatus): number {
  return status.jobCounts.running + status.jobCounts.queued - status.blockedCount;
}
