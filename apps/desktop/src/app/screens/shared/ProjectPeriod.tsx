import { useId, type ReactNode } from "react";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import { Checkbox, Input, Label } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import type { Draft } from "../../project-draft";

type Session = ProjectDto["sessions"][number];

// Period and per-session exclusions of one project. Shared by the first-run wizard and the Projects screen.
export function ProjectPeriod({
  project,
  draft,
  onChange,
  sessionActions,
}: {
  project: ProjectDto;
  draft: Draft;
  onChange: (patch: Partial<Draft>) => void;
  sessionActions?: (session: Session) => ReactNode;
}) {
  const id = useId();
  const dateMissing = draft.mode === "date" && draft.date === "";
  return (
    <fieldset className="space-y-4 rounded-md border p-4">
      <legend className="px-1 font-medium">{project.displayName}</legend>

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${id}-mode`} checked={draft.mode === "all"} onChange={() => onChange({ mode: "all" })} />
          {ru["period.all"]}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${id}-mode`} checked={draft.mode === "date"} onChange={() => onChange({ mode: "date" })} />
          {ru["period.from"]}
        </label>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-date`}>{ru["period.date"]}</Label>
          <Input
            id={`${id}-date`}
            type="date"
            className="w-auto"
            disabled={draft.mode === "all"}
            value={draft.date}
            onChange={(e) => onChange({ date: e.target.value })}
          />
        </div>
      </div>
      {dateMissing && <p role="alert">{ru["period.dateRequired"]}</p>}

      {project.sessions.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{ru["period.sessions"]}</p>
          {project.sessions.map((s, i) => {
            const excluded = draft.exclusions.includes(s.externalId);
            const sid = `${id}-s${i}`;
            return (
              <div key={s.id} className="flex flex-wrap items-center gap-2">
                <Checkbox
                  id={sid}
                  checked={excluded}
                  onCheckedChange={(v) =>
                    onChange({
                      exclusions: v === true
                        ? [...draft.exclusions, s.externalId]
                        : draft.exclusions.filter((x) => x !== s.externalId),
                    })
                  }
                />
                <Label htmlFor={sid}>
                  {ru["period.exclude"]}: {s.title ?? s.externalId}
                </Label>
                {s.missing && <span className="text-sm text-muted-foreground">{ru["session.missing"]}</span>}
                {s.issue && <span className="text-sm text-muted-foreground">{ru[`source.issue.${s.issue.kind}`]}</span>}
                {sessionActions?.(s)}
              </div>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
