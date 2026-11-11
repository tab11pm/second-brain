import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { draftFrom, toSelection, type Draft } from "../../project-draft";
import { errorText } from "../../state/error-text";
import { ProjectPeriod } from "../shared/ProjectPeriod";
import { refreshProjectData } from "./refresh";

type Session = ProjectDto["sessions"][number];

// Period, exclusions, session deletes and merge of one selected project.
export function SelectedProject({ project, projects }: { project: ProjectDto; projects: ProjectDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => draftFrom(project));
  const dateMissing = draft.mode === "date" && draft.date === "";
  const save = useMutation({
    mutationFn: () => core.updateProjectSelection(project.id, toSelection(draft)),
    onSettled: () => refreshProjectData(qc),
  });
  const others = projects.filter((p) => p.id !== project.id);

  return (
    <div className="space-y-4">
      <ProjectPeriod
        project={project}
        draft={draft}
        onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        sessionActions={(s) => <SessionDelete session={s} />}
      />
      <div className="space-y-2">
        <Button disabled={dateMissing || save.isPending} onClick={() => save.mutate()}>
          {ru["projects.save"]}
        </Button>
        {save.isError && <p role="alert">{errorText(save.error)}</p>}
      </div>
      {others.length > 0 && <Merge target={project} others={others} />}
    </div>
  );
}

// Keeping the session in the knowledge base or excluding it are two different deletes (§9.2).
function SessionDelete({ session }: { session: Session }) {
  return (
    <div className="flex flex-wrap gap-2">
      <DeleteAction session={session} exclude={false} />
      <DeleteAction session={session} exclude={true} />
    </div>
  );
}

function DeleteAction({ session, exclude }: { session: Session; exclude: boolean }) {
  const core = useCore();
  const qc = useQueryClient();
  const label = ru[exclude ? "projects.session.exclude" : "projects.session.keep"]!;
  const remove = useMutation({
    mutationFn: () => core.deleteSession(session.id, { exclude }),
    onSettled: () => refreshProjectData(qc, { search: true }),
  });
  return (
    <>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={remove.isPending}
            aria-label={`${label}: ${session.title ?? session.externalId}`}
          >
            {label}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ru["projects.session.title"]}</AlertDialogTitle>
            <AlertDialogDescription>
              {ru[exclude ? "projects.session.exclude.body" : "projects.session.keep.body"]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate()}>{label}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {remove.isError && <p role="alert">{errorText(remove.error)}</p>}
    </>
  );
}

// Merging only starts from an explicit choice and runs only after the confirmation (PRJ-03).
function Merge({ target, others }: { target: ProjectDto; others: ProjectDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [otherId, setOtherId] = useState("");
  const other = others.find((o) => o.id === otherId);
  const merge = useMutation({
    mutationFn: (sourceId: string) => core.mergeProjects(target.id, sourceId),
    onSuccess: () => setOtherId(""),
    onSettled: () => refreshProjectData(qc, { search: true }),
  });

  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-other`}>{ru["projects.merge.select"]}</Label>
        <div className="flex max-w-xl flex-wrap gap-2">
          <Select value={otherId} onValueChange={setOtherId}>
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
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" disabled={other === undefined || merge.isPending}>
                {ru["projects.merge.button"]}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{ru["projects.merge.title"]}</AlertDialogTitle>
                <AlertDialogDescription>
                  {ru["projects.merge.body"]!.replace("{other}", other?.displayName ?? "").replace("{target}", target.displayName)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
                <AlertDialogAction onClick={() => merge.mutate(otherId)}>{ru["projects.merge.button"]}</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
      {merge.isError && <p role="alert">{errorText(merge.error)}</p>}
    </div>
  );
}
