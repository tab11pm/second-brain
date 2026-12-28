import { useQuery } from "@tanstack/react-query";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { useRouteFocus } from "../../use-route-focus";
import { ExclusionsSection } from "../Projects/ExclusionsSection";
import { SourcesSection } from "../Projects/SourcesSection";

export function Sources() {
  const ref = useRouteFocus();
  const core = useCore();
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });
  return (
    <section className="space-y-8">
      <div className="space-y-2">
        <h1 ref={ref} tabIndex={-1}>
          {ru["settings.sources"]!}
        </h1>
        <p className="text-[15px] text-muted-foreground">{ru["sources.lead"]}</p>
      </div>
      <SourcesSection query={sources} />
      <ExclusionsSection sources={sources.data ?? []} />
    </section>
  );
}
