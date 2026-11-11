import { useQuery } from "@tanstack/react-query";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { ExclusionsSection } from "./ExclusionsSection";
import { ProjectLists } from "./ProjectLists";
import { SourcesSection } from "./SourcesSection";

export function Projects() {
  const ref = useRouteFocus();
  const core = useCore();
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });
  return (
    <section className="space-y-10">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.projects"]}
      </h1>
      <ScreenState query={projects} empty={{ when: projects.data?.length === 0, kind: "no_data" }}>
        {projects.data && <ProjectLists projects={projects.data} sources={sources.data ?? []} />}
      </ScreenState>
      <SourcesSection query={sources} />
      <ExclusionsSection sources={sources.data ?? []} />
    </section>
  );
}
