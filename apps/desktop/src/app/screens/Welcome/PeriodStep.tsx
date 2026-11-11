import type { ProjectDto } from "@second-brain/plugin-sdk";
import { ru } from "../../i18n/ru";
import type { Draft } from "../../project-draft";
import { ProjectPeriod } from "../shared/ProjectPeriod";

export function PeriodStep({
  projects,
  draftOf,
  setDraft,
}: {
  projects: ProjectDto[];
  draftOf: (p: ProjectDto) => Draft;
  setDraft: (p: ProjectDto, patch: Partial<Draft>) => void;
}) {
  if (projects.length === 0) return <p>{ru["period.none"]}</p>;
  return (
    <div className="space-y-6">
      <p>{ru["period.intro"]}</p>
      {projects.map((p) => (
        <ProjectPeriod key={p.id} project={p} draft={draftOf(p)} onChange={(patch) => setDraft(p, patch)} />
      ))}
    </div>
  );
}
