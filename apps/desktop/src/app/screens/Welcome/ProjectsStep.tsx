import { useId } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import { Checkbox, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@second-brain/ui";
import { formatActivity, sourceNames } from "../../format";
import { ru } from "../../i18n/ru";
import { isTemporaryPath } from "../../project-paths";
import type { Draft } from "../../project-draft";
import { ScreenState } from "../../state/ScreenState";
import { TemporaryGroup } from "../Projects/TemporaryGroup";
import { ProjectPeriod } from "../shared/ProjectPeriod";
import type { Preset } from "./wizard";

export function ProjectsStep({
  query,
  sources,
  draftOf,
  setDraft,
  presetOf,
  choosePreset,
}: {
  query: UseQueryResult<ProjectDto[]>;
  sources: SourceDto[];
  draftOf: (p: ProjectDto) => Draft;
  setDraft: (p: ProjectDto, patch: Partial<Draft>) => void;
  presetOf: (p: ProjectDto) => Preset;
  choosePreset: (p: ProjectDto, preset: Preset) => void;
}) {
  const row = (p: ProjectDto) => (
    <ProjectRow
      key={p.id}
      project={p}
      sourceName={sourceNames(p, sources)}
      draft={draftOf(p)}
      preset={presetOf(p)}
      onDraft={(patch) => setDraft(p, patch)}
      onPreset={(preset) => choosePreset(p, preset)}
    />
  );
  // Unselected projects in temporary folders are collapsed at the end; a selected one stays in the list.
  const all = query.data ?? [];
  const hidden = all.filter((p) => isTemporaryPath(p.canonicalPath) && !draftOf(p).selected);
  const hiddenIds = new Set(hidden.map((p) => p.id));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{ru["projects.hint"]}</p>
      <ScreenState query={query} empty={{ when: query.data?.length === 0, kind: "no_data" }}>
        <div className="panel rounded-[18px]">
          <ul className="divide-y divide-border">{all.filter((p) => !hiddenIds.has(p.id)).map(row)}</ul>
          {hidden.length > 0 && (
            <div className="border-t border-border p-1">
              <TemporaryGroup
                count={hidden.length}
                active={null}
                alone={hidden.length === all.length}
                listClassName="divide-y divide-border"
              >
                {hidden.map(row)}
              </TemporaryGroup>
            </div>
          )}
        </div>
      </ScreenState>
    </div>
  );
}

function ProjectRow({
  project,
  sourceName,
  draft,
  preset,
  onDraft,
  onPreset,
}: {
  project: ProjectDto;
  sourceName: string;
  draft: Draft;
  preset: Preset;
  onDraft: (patch: Partial<Draft>) => void;
  onPreset: (preset: Preset) => void;
}) {
  const id = useId();
  const name = project.displayName;
  return (
    <li className="space-y-3 px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Checkbox
          id={id}
          aria-label={name}
          aria-describedby={`${id}-info`}
          checked={draft.selected}
          onCheckedChange={(v) => onDraft({ selected: v === true })}
          className="shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{name}</p>
          <div id={`${id}-info`} className="space-y-0.5">
            <p className="font-mono text-xs text-muted-foreground">{project.canonicalPath ?? ru["project.noPath"]}</p>
            {project.recommendation && (
              <p className="text-xs">
                {ru["project.recent"]} {formatActivity(project)}
              </p>
            )}
          </div>
        </div>
        <p className="w-44 shrink-0 whitespace-nowrap text-sm">{sourceName}</p>
        <Select value={preset} disabled={!draft.selected} onValueChange={(v) => onPreset(v as Preset)}>
          <SelectTrigger aria-label={ru["welcome.periodFor"]!.replace("{name}", name)} className="w-52 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{ru["period.all"]}</SelectItem>
            <SelectItem value="month">{ru["welcome.preset.month"]}</SelectItem>
            <SelectItem value="quarter">{ru["welcome.preset.quarter"]}</SelectItem>
            <SelectItem value="custom">{ru["welcome.preset.custom"]}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {/* The row already names the project; the fieldset legend stays for screen readers only. */}
      {draft.selected && preset === "custom" && (
        <div className="[&_legend]:sr-only">
          <ProjectPeriod project={project} draft={draft} onChange={onDraft} />
        </div>
      )}
    </li>
  );
}
