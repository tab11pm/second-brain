import { useId } from "react";
import { Link } from "react-router";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import { Badge, Checkbox, cn } from "@second-brain/ui";
import { formatSize, sourceNames } from "../../format";
import { ru } from "../../i18n/ru";
import { TemporaryGroup } from "./TemporaryGroup";

// The left pane. The checkbox selects a project; the rest of the row opens it on the right (?id=).
// `labels` tells same-named projects apart (see distinguishingLabels in @second-brain/plugin-sdk); `temporary` are unselected projects in
// temporary folders, collapsed at the end of the recommended list.
export function ProjectLists({
  selected,
  recommended,
  temporary,
  labels,
  sources,
  activeId,
  busy,
  onToggle,
}: {
  selected: ProjectDto[];
  recommended: ProjectDto[];
  temporary: ProjectDto[];
  labels: Map<string, string>;
  sources: SourceDto[];
  activeId: string;
  busy: boolean;
  onToggle: (project: ProjectDto, on: boolean) => void;
}) {
  const row = (p: ProjectDto) => (
    <ProjectRow
      key={p.id}
      project={p}
      label={labels.get(p.id)}
      sources={sources}
      active={p.id === activeId}
      busy={busy}
      onToggle={onToggle}
    />
  );
  const recommendedSection = (
    <section aria-labelledby="projects-recommended">
      <h2 id="projects-recommended" className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
        {ru["projects.recommended"]}
      </h2>
      <ul>
        {recommended.map(row)}
      </ul>
      {temporary.length > 0 && (
        <TemporaryGroup
          count={temporary.length}
          active={temporary.some((p) => p.id === activeId) ? activeId : null}
          alone={selected.length === 0 && recommended.length === 0}
        >
          {temporary.map(row)}
        </TemporaryGroup>
      )}
    </section>
  );
  const selectedSection = (
    <section aria-labelledby="projects-selected">
      <h2 id="projects-selected" className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
        {ru["projects.selected"]}
      </h2>
      {selected.length === 0 ? (
        <p className="px-3 py-2 text-sm text-muted-foreground">{ru["projects.noneSelected"]}</p>
      ) : (
        <ul>
          {selected.map(row)}
        </ul>
      )}
    </section>
  );
  // New projects are the reason to look at this screen, so they come first.
  return (
    <div className="space-y-2">
      {recommended.some((p) => p.isNew) ? (
        <>
          {recommendedSection}
          {selectedSection}
        </>
      ) : (
        <>
          {selectedSection}
          {recommendedSection}
        </>
      )}
    </div>
  );
}

function ProjectRow({
  project,
  label,
  sources,
  active,
  busy,
  onToggle,
}: {
  project: ProjectDto;
  label: string | undefined;
  sources: SourceDto[];
  active: boolean;
  busy: boolean;
  onToggle: (project: ProjectDto, on: boolean) => void;
}) {
  const id = useId();
  const rec = project.recommendation;
  const details = [sourceNames(project, sources), rec ? formatSize(rec.sizeBytes) : ""].filter(Boolean).join(", ");
  return (
    <li
      className={cn("flex items-center gap-2 rounded-[12px] pl-3 hover:bg-selected/60", active && "bg-selected")}
    >
      <Checkbox
        id={id}
        aria-label={label === undefined ? project.displayName : `${project.displayName}, ${label}`}
        aria-describedby={`${id}-path`}
        checked={project.selected}
        disabled={busy}
        onCheckedChange={(v) => onToggle(project, v === true)}
        className="shrink-0"
      />
      <span id={`${id}-path`} className="sr-only">
        {project.canonicalPath ?? ru["project.noPath"]}
      </span>
      <Link
        to={`?${new URLSearchParams({ id: project.id })}`}
        aria-current={active ? "true" : undefined}
        className="min-w-0 flex-1 rounded-[12px] py-2 pr-3 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold">{project.displayName}</span>
            {project.isNew && <Badge variant="secondary">{ru["projects.new"]}</Badge>}
          </span>
          {rec && (
            <span className="shrink-0 text-xs text-muted-foreground">
              {rec.lastActivityAt === null ? ru["project.dateUnknown"] : new Date(rec.lastActivityAt).toLocaleDateString("ru-RU")}
            </span>
          )}
        </span>
        {label !== undefined && (
          // Wraps rather than truncates: the part that tells the projects apart must stay visible.
          <span className="block break-all text-xs text-muted-foreground" title={project.canonicalPath ?? undefined}>
            {label}
          </span>
        )}
        <span className="block truncate text-xs text-muted-foreground">{details}</span>
      </Link>
    </li>
  );
}
