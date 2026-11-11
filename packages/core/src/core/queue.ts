import type { JobDto } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";

export function toJobDto(j: JobRow): JobDto {
  return {
    id: j.id,
    type: j.type,
    state: j.state,
    attempts: j.attempts,
    nextAttemptAt: j.nextAttemptAt,
    blockedReason: j.blockedReason,
    error: j.error,
    projectId: j.projectId,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}

export async function readPaused(repo: Repository): Promise<boolean> {
  const row = await repo.read((tx) => tx.get("settings", "queue"));
  return (row?.value as { paused?: boolean } | undefined)?.paused === true;
}
