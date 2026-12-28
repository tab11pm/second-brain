import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { distinguishingLabels, type ProjectDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { isTemporaryPath } from "../../project-paths";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { ProjectLists } from "./ProjectLists";
import { refreshProjectData } from "./refresh";
import { SelectedProject } from "./SelectedProject";

// Recent activity first (PRJ-01); a project without a recommendation goes last.
const byActivity = (a: ProjectDto, b: ProjectDto) =>
  (b.recommendation?.lastActivityAt ?? "").localeCompare(a.recommendation?.lastActivityAt ?? "");

export function Projects() {
  const ref = useRouteFocus();
  const core = useCore();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });
  const [unselected, setUnselected] = useState(false);
  const toggle = useMutation({
    mutationFn: ({ project, selected }: { project: ProjectDto; selected: boolean }) =>
      core.updateProjectSelection(project.id, { selected, importFrom: project.importFrom, exclusions: project.exclusions }),
    onSuccess: (_, { selected }) => setUnselected(!selected),
    onSettled: () => refreshProjectData(qc),
  });

  const h1 = (
    <h1 ref={ref} tabIndex={-1} className="sr-only">
      {ru["nav.projects"]}
    </h1>
  );
  const list = projects.data ?? [];
  const labels = useMemo(() => distinguishingLabels(list), [list]);
  const selected = list.filter((p) => p.selected);
  const notSelected = list.filter((p) => !p.selected).sort(byActivity);
  const recommended = notSelected.filter((p) => !isTemporaryPath(p.canonicalPath));
  const temporary = notSelected.filter((p) => isTemporaryPath(p.canonicalPath));
  // The project from ?id; an unknown id falls back to the first selected, then the first recommended one.
  // A temporary folder is the last choice, so it is only the default when nothing else exists.
  const active = list.find((p) => p.id === params.get("id")) ?? [...selected, ...recommended, ...temporary][0];

  if (active === undefined) {
    return (
      <div className="flex min-h-0 flex-1 gap-2">
        {h1}
        <div className="panel-read flex min-h-0 flex-1 flex-col overflow-auto rounded-[18px] px-7 py-6">
          <ScreenState
            query={projects}
            empty={{
              when: projects.data?.length === 0,
              kind: "no_data",
              action: (
                <Link to="/settings/sources" className="mt-3 inline-block text-sm underline underline-offset-4">
                  {ru["projects.checkSources"]}
                </Link>
              ),
            }}
          >
            {null}
          </ScreenState>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 gap-2">
      {h1}
      <div className="panel flex min-h-0 w-[350px] shrink-0 flex-col overflow-auto rounded-[18px] p-2 max-[1180px]:w-[310px]">
        {unselected && (
          <p role="status" className="px-2 pt-1 text-sm">
            {ru["projects.unselected"]}
          </p>
        )}
        {toggle.isError && (
          <p role="alert" className="px-2 pt-1 text-sm">
            {errorText(toggle.error)}
          </p>
        )}
        <ProjectLists
          selected={selected}
          recommended={recommended}
          temporary={temporary}
          labels={labels}
          sources={sources.data ?? []}
          activeId={active.id}
          busy={toggle.isPending}
          onToggle={(project, on) => toggle.mutate({ project, selected: on })}
        />
      </div>
      <div className="panel-read flex min-h-0 flex-1 flex-col overflow-auto rounded-[18px] px-7 py-6">
        <div className="max-w-[760px] space-y-6">
          <div className="space-y-2">
            <h2 className="text-[25px] leading-tight font-bold tracking-tight">{active.displayName}</h2>
            <p className="font-mono text-xs break-all text-muted-foreground">
              {active.canonicalPath ?? ru["project.noPath"]}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <p className="text-sm">{active.selected ? ru["projects.state.selected"] : ru["projects.state.unselected"]}</p>
              {!active.selected && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={toggle.isPending}
                  loading={toggle.isPending}
                  onClick={() => toggle.mutate({ project: active, selected: true })}
                >
                  {ru["projects.select"]}
                </Button>
              )}
            </div>
          </div>
          {active.selected && (
            <SelectedProject key={active.id} project={active} projects={list} sources={sources.data ?? []} />
          )}
        </div>
      </div>
    </div>
  );
}
