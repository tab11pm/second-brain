import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { useSounds } from "../../sounds/context";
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
  // A submitted query sounds once when its results arrive; refetches of the same query (core events) stay silent.
  const sounds = useSounds();
  const soundedQuery = useRef<string | null>(null);
  useEffect(() => {
    if (!hasText) {
      soundedQuery.current = null;
      return;
    }
    const key = JSON.stringify(query);
    if (!search.isSuccess || soundedQuery.current === key) return;
    soundedQuery.current = key;
    sounds.play((search.data?.items.length ?? 0) > 0 ? "found" : "empty");
  }, [hasText, query, search.isSuccess, search.data, sounds]);

  const apply = (next: SearchParams) => setSp(toSearchParams(next));
  const hrefFor = (overrides: Partial<SearchParams>) => ({ search: toSearchParams({ ...params, ...overrides }).toString() });
  // Unselected projects stay searchable (MCP-04); the hint only explains an empty result.
  const noneSelected = projects.data !== undefined && !projects.data.some((p) => p.selected);
  const page = hasText ? search.data : undefined;
  const items = page?.items ?? [];
  // An id without text is a record opened from elsewhere (the overview): the record shows without a result list.
  const id = params.id || null;
  // Without an id in the URL the first hit is shown, so the panes are never empty while there are results.
  const selectedId = id ?? items[0]?.id;

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2">
      <h1 ref={ref} tabIndex={-1} className="sr-only">
        {ru["nav.search"]}
      </h1>
      <SearchForm
        params={params}
        projects={projects.data ?? []}
        sources={sources.data ?? []}
        total={hasText ? search.data?.total : undefined}
        onSubmit={apply}
      />
      <div className="flex min-h-0 flex-1 gap-2">
        {!hasText && id !== null ? (
          <>
            <div className="panel flex min-h-0 w-[310px] shrink-0 flex-col overflow-auto rounded-[18px] p-4 max-[1179px]:w-[290px]">
              <p className="text-muted-foreground">{ru["search.hint.empty"]}</p>
            </div>
            <RecordView key={id} id={id} projects={projects.data ?? []} />
          </>
        ) : page && items.length > 0 && selectedId !== undefined ? (
          <>
            <ResultList
              page={page}
              sources={sources.data ?? []}
              projects={projects.data ?? []}
              selectedId={selectedId}
              hrefFor={(id) => hrefFor({ id })}
              onNext={(cursor) => apply({ ...params, cursor, id: null })}
            />
            {/* Keyed by id so the quote picked for one record never carries over to another. */}
            <RecordView key={selectedId} id={selectedId} projects={projects.data ?? []} />
          </>
        ) : (
          <div className="panel-read flex min-h-0 flex-1 flex-col overflow-auto rounded-[18px] p-6">
            {!hasText ? (
              <p className="text-muted-foreground">{ru["search.hint.empty"]}</p>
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
                {null}
              </ScreenState>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
