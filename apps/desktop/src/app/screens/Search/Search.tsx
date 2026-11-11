import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { RecordView } from "./RecordView";
import { ResultList } from "./ResultList";
import { SearchForm } from "./SearchForm";
import { parseSearchParams, toSearchParams, toSearchQuery, type SearchParams } from "./search-params";

export function Search() {
  const ref = useRouteFocus();
  const core = useCore();
  const [sp, setSp] = useSearchParams();
  const params = parseSearchParams(sp);
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });

  // An empty query is a hint, not an error, so the core is not called for it.
  const query = toSearchQuery(params);
  const hasText = query.text !== "";
  const search = useQuery({
    queryKey: qk.search(query),
    queryFn: () => core.search(query),
    enabled: hasText,
  });

  const apply = (next: SearchParams) => setSp(toSearchParams(next));
  const hrefFor = (overrides: Partial<SearchParams>) => ({ search: toSearchParams({ ...params, ...overrides }).toString() });
  // Unselected projects stay searchable (MCP-04); the hint only explains an empty result.
  const noneSelected = projects.data !== undefined && !projects.data.some((p) => p.selected);

  return (
    <section className="space-y-6">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.search"]}
      </h1>
      <SearchForm params={params} projects={projects.data ?? []} sources={sources.data ?? []} onSubmit={apply} />
      {!hasText ? (
        <p className="rounded-md border bg-card p-4 text-muted-foreground">{ru["search.hint.empty"]}</p>
      ) : (
        <ScreenState
          query={search}
          empty={{
            when: search.data?.total === 0,
            kind: noneSelected ? "no_selected_projects" : "no_matches",
            action: noneSelected ? (
              <Link to="/projects" className="mt-2 inline-block underline underline-offset-4">
                {ru["search.toProjects"]}
              </Link>
            ) : undefined,
          }}
        >
          {search.data && (
            <ResultList
              page={search.data}
              sources={sources.data ?? []}
              projects={projects.data ?? []}
              hrefFor={(id) => hrefFor({ id })}
              onNext={(cursor) => apply({ ...params, cursor, id: null })}
            />
          )}
        </ScreenState>
      )}
      {/* Keyed by id so an open excerpt from one record never carries over to another. */}
      {params.id !== null && <RecordView key={params.id} id={params.id} closeTo={hrefFor({ id: null })} />}
    </section>
  );
}
