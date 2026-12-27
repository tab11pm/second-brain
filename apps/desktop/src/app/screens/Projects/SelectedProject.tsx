import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@second-brain/ui";
import { Trash2 } from "lucide-react";
import { useCore } from "../../core-context";
import { sourceNames } from "../../format";
import { ru } from "../../i18n/ru";
import { draftFrom, toSelection, type Draft } from "../../project-draft";
import { errorText } from "../../state/error-text";
import { ProjectPeriod } from "../shared/ProjectPeriod";
import { refreshProjectData } from "./refresh";

type Session = ProjectDto["sessions"][number];

// Twin box, period, sessions, save and merge of one selected project. The header is drawn by the Projects screen.
export function SelectedProject({
  project,
  projects,
  sources,
}: {
  project: ProjectDto;
  projects: ProjectDto[];
  sources: SourceDto[];
}) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(project));
  const [mergeWith, setMergeWith] = useState("");
  const [mergeOpen, setMergeOpen] = useState(false);
  const dateMissing = draft.mode === "date" && draft.date === "";
  const saved = toSelection(draftFrom(project));
  const next = toSelection(draft);
  const dirty =
    next.importFrom !== saved.importFrom ||
    next.exclusions.length !== saved.exclusions.length ||
    next.exclusions.some((x) => !saved.exclusions.includes(x));
  const save = useMutation({
    meta: { sound: 'done' },
    mutationFn: () => core.updateProjectSelection(project.id, toSelection(draft)),
    onSettled: () => refreshProjectData(qc),
  });
  const merge = useMutation({
    meta: { sound: 'done' },
    mutationFn: (sourceId: string) => core.mergeProjects(project.id, sourceId),
    onSuccess: () => setMergeWith(""),
    onSettled: () => refreshProjectData(qc, { search: true }),
  });
  const others = projects.filter((p) => p.id !== project.id);
  const other = others.find((o) => o.id === mergeWith);
  // Same folder in another source: a one-click merge that still asks first (PRJ-03).
  const twin = others.find((o) => o.canonicalPath !== null && o.canonicalPath === project.canonicalPath);

  return (
    <div className="space-y-6">
      {twin && (
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-selected/50 px-3.5 py-3">
          <p className="min-w-0 flex-1 basis-64 text-sm">
            {ru["projects.twin"]!.replace("{source}", sourceNames(twin, sources))}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={merge.isPending}
            onClick={() => {
              setMergeWith(twin.id);
              setMergeOpen(true);
            }}
          >
            {ru["projects.twin.button"]}
          </Button>
        </div>
      )}

      {/* The header above already shows the name, so the fieldset legend is for screen readers only here. */}
      <div className="[&_legend]:sr-only">
        <ProjectPeriod
          project={project}
          draft={draft}
          onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
          sessionActions={(s) => <SessionDelete session={s} />}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!dirty || dateMissing || save.isPending} loading={save.isPending} onClick={() => save.mutate()}>
          {ru["projects.save"]}
        </Button>
        {dirty && <p className="text-sm text-muted-foreground">{ru["projects.unsaved"]}</p>}
        {save.isError && <p role="alert" className="basis-full text-sm">{errorText(save.error)}</p>}
      </div>

      {others.length > 0 && (
        <section aria-labelledby={`${id}-merge`} className="space-y-3">
          <h3 id={`${id}-merge`} className="text-[15px] font-bold">
            {ru["projects.merge.heading"]}
          </h3>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-other`}>{ru["projects.merge.select"]}</Label>
            <div className="flex max-w-xl flex-wrap gap-2">
              <Select value={mergeWith} onValueChange={setMergeWith}>
                <SelectTrigger id={`${id}-other`} className="w-auto min-w-48">
                  <SelectValue placeholder={ru["projects.merge.placeholder"]} />
                </SelectTrigger>
                <SelectContent>
                  {others.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                disabled={other === undefined || merge.isPending}
                loading={merge.isPending}
                onClick={() => setMergeOpen(true)}
              >
                {ru["projects.merge.button"]}
              </Button>
            </div>
            {merge.isError && <p role="alert" className="text-sm">{errorText(merge.error)}</p>}
          </div>
        </section>
      )}

      {/* One confirmation for both the twin box and the merge select. */}
      <AlertDialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ru["projects.merge.title"]}</AlertDialogTitle>
            <AlertDialogDescription>
              {ru["projects.merge.body"]!.replace("{other}", other?.displayName ?? "").replace("{target}", project.displayName)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
            <AlertDialogAction onClick={() => merge.mutate(mergeWith)}>{ru["projects.merge.button"]}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// Keeping the session in the knowledge base or excluding it are two different deletes (§9.2); one dialog offers both.
function SessionDelete({ session }: { session: Session }) {
  const core = useCore();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const name = session.title ?? session.externalId;
  const remove = useMutation({
    meta: { sound: 'remove' },
    mutationFn: (exclude: boolean) => core.deleteSession(session.id, { exclude }),
    onSettled: () => refreshProjectData(qc, { search: true }),
  });
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="size-8"
        disabled={remove.isPending}
        loading={remove.isPending}
        aria-label={`${ru["projects.session.delete"]}: ${name}`}
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden="true" className="size-4" />
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ru["projects.session.title"]}</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <span className="block">
                {ru["projects.session.keep"]}: {ru["projects.session.keep.body"]}
              </span>
              <span className="block">
                {ru["projects.session.exclude"]}: {ru["projects.session.exclude.body"]}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
            <AlertDialogAction
              className="border border-control-border bg-secondary text-secondary-foreground hover:bg-accent"
              onClick={() => remove.mutate(false)}
            >
              {ru["projects.session.keep"]}
            </AlertDialogAction>
            <AlertDialogAction onClick={() => remove.mutate(true)}>{ru["projects.session.exclude"]}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {remove.isError && <p role="alert" className="basis-full text-sm">{errorText(remove.error)}</p>}
    </>
  );
}
