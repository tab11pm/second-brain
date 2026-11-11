import { useId, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import { Badge, Checkbox, Label } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { formatActivity, sourceNames } from "../../format";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { refreshProjectData } from "./refresh";
import { SelectedProject } from "./SelectedProject";

// Recent activity first (PRJ-01); a project without a recommendation goes last.
const byActivity = (a: ProjectDto, b: ProjectDto) =>
  (b.recommendation?.lastActivityAt ?? "").localeCompare(a.recommendation?.lastActivityAt ?? "");

export function ProjectLists({ projects, sources }: { projects: ProjectDto[]; sources: SourceDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  const [unselected, setUnselected] = useState(false);
  const toggle = useMutation({
    mutationFn: ({ project, selected }: { project: ProjectDto; selected: boolean }) =>
      core.updateProjectSelection(project.id, { selected, importFrom: project.importFrom, exclusions: project.exclusions }),
    onSuccess: (_, { selected }) => setUnselected(!selected),
    onSettled: () => refreshProjectData(qc),
  });

  const selected = projects.filter((p) => p.selected);
  const recommended = projects.filter((p) => !p.selected).sort(byActivity);
  const onToggle = (project: ProjectDto, on: boolean) => toggle.mutate({ project, selected: on });

  return (
    <div className="space-y-8">
      <section aria-labelledby="projects-selected" className="space-y-4">
        <h2 id="projects-selected" className="text-lg font-semibold">
          {ru["projects.selected"]}
        </h2>
        {unselected && <p role="status">{ru["projects.unselected"]}</p>}
        {toggle.isError && <p role="alert">{errorText(toggle.error)}</p>}
        {selected.length === 0 ? (
          <p>{ru["projects.noneSelected"]}</p>
        ) : (
          <ul className="space-y-4">
            {selected.map((p) => (
              <ProjectItem key={p.id} project={p} sources={sources} busy={toggle.isPending} onToggle={(on) => onToggle(p, on)}>
                <SelectedProject project={p} projects={projects} />
              </ProjectItem>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="projects-recommended" className="space-y-4">
        <h2 id="projects-recommended" className="text-lg font-semibold">
          {ru["projects.recommended"]}
        </h2>
        <ul className="space-y-3">
          {recommended.map((p) => (
            <ProjectItem key={p.id} project={p} sources={sources} busy={toggle.isPending} onToggle={(on) => onToggle(p, on)} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function ProjectItem({
  project,
  sources,
  busy,
  onToggle,
  children,
}: {
  project: ProjectDto;
  sources: SourceDto[];
  busy: boolean;
  onToggle: (selected: boolean) => void;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <li className="space-y-4 rounded-md border bg-card p-4">
      <div className="flex gap-3">
        <Checkbox
          id={id}
          checked={project.selected}
          disabled={busy}
          onCheckedChange={(v) => onToggle(v === true)}
          aria-describedby={`${id}-info`}
          className="mt-0.5"
        />
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={id}>{project.displayName}</Label>
            {project.isNew && <Badge variant="secondary">{ru["projects.new"]}</Badge>}
          </div>
          <p id={`${id}-info`} className="text-sm text-muted-foreground">
            {project.canonicalPath ?? ru["project.noPath"]}
          </p>
          {project.recommendation && (
            <p className="text-sm">
              {ru["project.recent"]} {formatActivity(project)}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {ru["project.sources"]} {sourceNames(project, sources)}
          </p>
        </div>
      </div>
      {children}
    </li>
  );
}
