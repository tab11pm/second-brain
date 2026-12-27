import type { CoreClient, CoreStatus, JobState, ProjectDto, ReplacementDto, SourceDto } from "@second-brain/plugin-sdk";

export interface Summary {
  status: CoreStatus;
  projects: ProjectDto[];
  sources: SourceDto[];
  activeCardJobs: number;
}

const ACTIVE: JobState[] = ["queued", "running", "retry_wait"];

// Module-level so useCoreData keeps one identity for it.
export async function loadSummary(core: CoreClient): Promise<Summary> {
  const [status, projects, sources, jobs] = await Promise.all([
    core.getStatus(),
    core.listProjects(),
    core.listSources(),
    core.listJobs({ state: ACTIVE }),
  ]);
  return { status, projects, sources, activeCardJobs: jobs.filter((j) => j.type === "card").length };
}

export function loadReplacements(core: CoreClient): Promise<ReplacementDto[]> {
  return core.listReplacements();
}

export type EmptyReason = "no_model" | "building" | "none";

// Why the feed is empty: no model is the first thing to fix, then cards still being written, then nothing in the period.
export function emptyReason(summary: Summary): EmptyReason {
  if (!summary.status.providerConfigured) return "no_model";
  if (summary.activeCardJobs > 0) return "building";
  return "none";
}
