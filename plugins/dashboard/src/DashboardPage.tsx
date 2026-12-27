import { useMemo, useState } from "react";
import type { AtomDto, ReplacementDto, UiPageProps } from "@second-brain/plugin-sdk";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@second-brain/ui";
import { Feed } from "./Feed";
import { count, periodSince, type Period } from "./format";
import { emptyReason, loadReplacements, loadSummary } from "./loaders";
import { Replacement } from "./Replacement";
import { Summary } from "./Summary";
import { strings } from "./strings";
import { useCoreData } from "./useCoreData";
import { useFeed, type Filter } from "./useFeed";

const PERIODS: Period[] = ["m3", "all"];

// "What did I stop on": the feed and the open question on the left, the state of the base on the right.
export function DashboardPage({ core, heading, open }: UiPageProps) {
  const [period, setPeriod] = useState<Period>("m3");
  const [filter, setFilter] = useState<Filter>("all");
  const since = useMemo(() => periodSince(period, new Date()), [period]);
  const now = new Date();

  const feed = useFeed(core, since, filter);
  const replacements = useCoreData(core, loadReplacements);
  const summary = useCoreData(core, loadSummary);
  const projects = summary.data?.projects;
  const projectNames = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p.displayName])), [projects]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 min-[860px]:flex-row">
      <section className="panel-read flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-[18px] p-6 max-[859px]:overflow-visible">
        <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
          <div>
            {heading}
            <p className="mt-1.5 text-sm text-muted-foreground">
              {feed.phase === "ready" ? leadText(filter, feed.total, feed.counts) : ""}
            </p>
          </div>
          <Select value={period} onValueChange={(v) => setPeriod(v === "all" ? "all" : "m3")}>
            <SelectTrigger aria-label={strings.period} size="sm" className="shrink-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p} value={p}>
                  {strings.periodOptions[p]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Replacement
          phase={replacements.phase}
          items={replacements.data ?? []}
          projectName={(id) => projectNames.get(id)}
          now={now}
          onOpen={(cardId) => open({ record: cardId })}
          onRetry={replacements.retry}
          onConfirm={async (atomId) => {
            await core.confirmSupersedes(atomId);
            replacements.update((items: ReplacementDto[]) => items.filter((r) => r.atomId !== atomId));
          }}
        />

        <Feed
          feed={feed}
          filter={filter}
          onFilter={setFilter}
          reason={summary.data !== null ? emptyReason(summary.data) : null}
          projectNames={projectNames}
          now={now}
          open={open}
        />
      </section>

      <aside
        aria-label={strings.summary.label}
        className="panel flex min-h-0 shrink-0 flex-col overflow-auto rounded-[18px] p-5 min-[860px]:w-[300px] max-[859px]:overflow-visible"
      >
        <Summary phase={summary.phase} data={summary.data} now={now} open={open} onRetry={summary.retry} />
      </aside>
    </div>
  );
}

// The lead describes the base, not the filter: `total` counts only the cards that match the filter,
// so the card count is shown for the unfiltered feed only. `counts` ignores the filter.
function leadText(filter: Filter, total: number, counts: Record<AtomDto["type"], number> | undefined): string {
  const w = strings.lead.words;
  const decisions = counts?.decision ?? 0;
  const solutions = counts?.solution ?? 0;
  const atoms = Object.values(counts ?? {}).reduce((sum, n) => sum + n, 0);
  if (atoms === 0) return strings.lead.empty;
  const parts = [count(decisions, w.decision), count(solutions, w.solution)];
  if (filter === "all") parts.push(count(total, w.card));
  return strings.lead.summary(parts);
}
