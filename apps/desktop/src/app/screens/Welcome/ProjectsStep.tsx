import { useId } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import { Checkbox, Label } from "@second-brain/ui";
import { formatActivity } from "../../format";
import { ru } from "../../i18n/ru";
import type { Draft } from "../../project-draft";
import { ScreenState } from "../../state/ScreenState";

export function ProjectsStep({
  query,
  draftOf,
  setDraft,
}: {
  query: UseQueryResult<ProjectDto[]>;
  draftOf: (p: ProjectDto) => Draft;
  setDraft: (p: ProjectDto, patch: Partial<Draft>) => void;
}) {
  return (
    <div className="space-y-4">
      <p>{ru["projects.hint"]}</p>
      <ScreenState query={query} empty={{ when: query.data?.length === 0, kind: "no_data" }}>
        <ul className="space-y-3">
          {query.data?.map((p) => (
            <ProjectRow key={p.id} project={p} selected={draftOf(p).selected} onChange={(selected) => setDraft(p, { selected })} />
          ))}
        </ul>
      </ScreenState>
    </div>
  );
}

function ProjectRow({
  project,
  selected,
  onChange,
}: {
  project: ProjectDto;
  selected: boolean;
  onChange: (selected: boolean) => void;
}) {
  const id = useId();
  return (
    <li className="flex gap-3 rounded-md border p-4">
      <Checkbox
        id={id}
        checked={selected}
        onCheckedChange={(v) => onChange(v === true)}
        aria-describedby={`${id}-info`}
        className="mt-0.5"
      />
      <div className="space-y-1">
        <Label htmlFor={id}>{project.displayName}</Label>
        <p id={`${id}-info`} className="text-sm text-muted-foreground">
          {project.canonicalPath ?? ru["project.noPath"]}
        </p>
        {project.recommendation && (
          <p className="text-sm">
            {ru["project.recent"]} {formatActivity(project)}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          {ru["project.sources"]} {project.sources.length}
        </p>
      </div>
    </li>
  );
}
