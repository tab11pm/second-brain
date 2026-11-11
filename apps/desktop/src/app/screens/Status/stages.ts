import type { JobDto, JobState } from "@second-brain/plugin-sdk";

export type StateCounts = Record<JobState, number>;

// Count of jobs of one type in each state (JOB-05).
export function countByState(jobs: JobDto[], type: JobDto["type"]): StateCounts {
  const counts: StateCounts = { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 };
  for (const j of jobs) if (j.type === type) counts[j.state] += 1;
  return counts;
}
