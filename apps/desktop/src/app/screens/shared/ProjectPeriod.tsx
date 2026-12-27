import { useId, type ReactNode } from "react";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import { Checkbox, Input, Label } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import type { Draft } from "../../project-draft";

type Session = ProjectDto["sessions"][number];

// Period, and which sessions are taken. A checked session is taken; the draft keeps the unchecked ones as exclusions.
// Shared by the first-run wizard and the Projects screen, so the props stay the same for both.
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
  const taken = project.sessions.filter((s) => !draft.exclusions.includes(s.externalId)).length;
  return (
    <fieldset className="min-w-0 space-y-5">
      <legend className="mb-2 text-sm font-semibold">{project.displayName}</legend>

      <div className="space-y-3">
        <p className="text-[15px] font-bold">{ru["period.question"]}</p>
        <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-primary"
              name={`${id}-mode`}
              checked={draft.mode === "all"}
              onChange={() => onChange({ mode: "all" })}
            />
            {ru["period.all"]}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              className="accent-primary"
              name={`${id}-mode`}
              checked={draft.mode === "date"}
              onChange={() => onChange({ mode: "date" })}
            />
            {ru["period.from"]}
          </label>
          {draft.mode === "date" && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-date`}>{ru["period.date"]}</Label>
              <Input
                id={`${id}-date`}
                type="date"
                className="w-auto"
                value={draft.date}
                onChange={(e) => onChange({ date: e.target.value })}
              />
            </div>
          )}
        </div>
        {dateMissing && <p role="alert" className="text-sm">{ru["period.dateRequired"]}</p>}
      </div>

      {project.sessions.length > 0 && (
        <section aria-labelledby={`${id}-sessions`} className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <h3 id={`${id}-sessions`} className="text-[15px] font-bold">
              {ru["period.sessions"]}
            </h3>
            <span className="text-sm text-muted-foreground">
              {ru["period.sessions.count"]!.replace("{n}", String(taken)).replace("{m}", String(project.sessions.length))}
            </span>
          </div>
          <ul>
            {project.sessions.map((s, i) => {
              const excluded = draft.exclusions.includes(s.externalId);
              const sid = `${id}-s${i}`;
              const text = s.title ?? s.externalId;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-3 border-t border-border py-2">
                  <Checkbox
                    id={sid}
                    checked={!excluded}
                    onCheckedChange={(v) =>
                      onChange({
                        exclusions:
                          v === true
                            ? draft.exclusions.filter((x) => x !== s.externalId)
                            : [...draft.exclusions, s.externalId],
                      })
                    }
                    className="shrink-0"
                  />
                  <Label htmlFor={sid} title={text} className="block min-w-0 flex-1 truncate font-normal">
                    {text}
                  </Label>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {s.lastActivityAt === null
                      ? ru["project.dateUnknown"]
                      : new Date(s.lastActivityAt).toLocaleDateString("ru-RU")}
                  </span>
                  {s.missing && <span className="text-sm text-muted-foreground">{ru["session.missing"]}</span>}
                  {s.issue && <span className="text-sm text-muted-foreground">{ru[`source.issue.${s.issue.kind}`]}</span>}
                  {sessionActions?.(s)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </fieldset>
  );
}
