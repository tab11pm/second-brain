import type { AtomDto, RecentCardDto, UiPageProps } from "@second-brain/plugin-sdk";
import { Button, cn } from "@second-brain/ui";
import { AtomIcon, ErrorNote } from "./parts";
import { formatDay } from "./format";
import { FILTER_TYPES, type Filter } from "./useFeed";
import { strings } from "./strings";
import type { EmptyReason } from "./loaders";

type Open = UiPageProps["open"];
type FeedData = {
  phase: "loading" | "error" | "ready";
  items: RecentCardDto[];
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  loadMore: () => void;
  retry: () => void;
};

const FILTERS: Filter[] = ["all", "decisions", "problems"];
const ATOM_LIMIT = 2;
// Decision first, then the problem and its fix, then the limit and the plain fact.
const ATOM_ORDER: AtomDto["type"][] = ["decision", "problem", "solution", "constraint", "fact"];

export function Feed({
  feed,
  filter,
  onFilter,
  reason,
  projectNames,
  now,
  open,
}: {
  feed: FeedData;
  filter: Filter;
  onFilter: (f: Filter) => void;
  reason: EmptyReason | null;
  projectNames: Map<string, string>;
  now: Date;
  open: Open;
}) {
  const empty = feed.phase === "ready" && feed.items.length === 0;
  // An empty unfiltered feed shows only the reason; the filter appears as soon as it can change the result.
  const showHeader = !(empty && filter === "all");
  return (
    <>
      {showHeader && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5">
          <h2 className="text-[15px] font-bold">{strings.feed.heading}</h2>
          <div role="group" aria-label={strings.filterGroup} className="flex gap-0.5 rounded-[11px] bg-background/35 p-0.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => onFilter(f)}
                className={cn(
                  "h-[30px] rounded-[9px] px-3 font-semibold",
                  filter === f ? "bg-selected text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {strings.filters[f]}
              </button>
            ))}
          </div>
        </div>
      )}

      {feed.phase === "loading" && <p role="status" className="mt-4 text-muted-foreground">{strings.feed.loading}</p>}
      {feed.phase === "error" && (
        <ErrorNote message={strings.feed.error} retry={strings.feed.retry} onRetry={feed.retry} />
      )}
      {empty && reason !== null && <EmptyFeed reason={reason} open={open} />}

      {feed.phase === "ready" && feed.items.length > 0 && (
        <ol className="mt-1 divide-y divide-border">
          {feed.items.map((card) => (
            <li key={card.id}>
              <FeedItem
                card={card}
                types={FILTER_TYPES[filter]}
                projectName={projectNames.get(card.projectId)}
                now={now}
                onOpen={() => open({ record: card.id })}
              />
            </li>
          ))}
        </ol>
      )}

      {feed.moreFailed && <ErrorNote message={strings.feed.moreError} retry={strings.feed.retry} onRetry={feed.loadMore} />}
      {feed.phase === "ready" && feed.hasMore && (
        <div className="mt-3 flex justify-center">
          <Button variant="outline" disabled={feed.loadingMore} onClick={feed.loadMore}>
            {feed.loadingMore ? strings.feed.loadingMore : strings.feed.showMore}
          </Button>
        </div>
      )}
    </>
  );
}

function FeedItem({
  card,
  types,
  projectName,
  now,
  onOpen,
}: {
  card: RecentCardDto;
  types: AtomDto["type"][] | undefined;
  projectName: string | undefined;
  now: Date;
  onOpen: () => void;
}) {
  // The two-line limit applies after the ordering.
  const atoms = card.atoms
    .filter((a) => types === undefined || types.includes(a.type))
    .sort((a, b) => ATOM_ORDER.indexOf(a.type) - ATOM_ORDER.indexOf(b.type))
    .slice(0, ATOM_LIMIT);
  // A superseded card stays in the feed, muted and marked.
  const muted = card.superseded ? "text-muted-foreground" : "";
  return (
    // One control per card: its accessible name is the title, the rest of the row is description.
    // The row is wider than the column by its padding, so the text lines up with the heading and only the hover extends.
    <button
      type="button"
      aria-label={card.title}
      onClick={onOpen}
      className="-mx-3 grid w-[calc(100%+1.5rem)] grid-cols-[92px_minmax(0,1fr)] items-start gap-x-4 rounded-[13px] px-3 py-2.5 text-left hover:bg-accent"
    >
      <span className="pt-px text-muted-foreground">{formatDay(card.eventAt, now) || strings.feed.noDate}</span>
      <span className="block min-w-0">
        <span className="flex flex-wrap justify-between gap-x-3.5 gap-y-0.5">
          <span className={cn("font-semibold text-[14.5px]", muted)}>{card.title}</span>
          <span className="text-muted-foreground">
            {card.superseded && <span className="mr-3.5">{strings.feed.superseded}</span>}
            {projectName}
          </span>
        </span>
        {atoms.map((a) => (
          <span key={a.id} className={cn("mt-1.5 flex gap-2.5 text-sm leading-snug", muted)}>
            <AtomIcon type={a.type} />
            <span className="line-clamp-2 min-w-0">
              <span className="text-muted-foreground">{strings.feed.atomLabel[a.type]}: </span>
              {a.text}
            </span>
          </span>
        ))}
      </span>
    </button>
  );
}

function EmptyFeed({ reason, open }: { reason: EmptyReason; open: Open }) {
  const copy =
    reason === "no_model" ? strings.feed.emptyNoModel : reason === "building" ? strings.feed.emptyBuilding : strings.feed.emptyNone;
  return (
    <section aria-labelledby="overview-empty" className="mt-6 rounded-[14px] bg-secondary px-5 py-4">
      <h2 id="overview-empty" className="text-[15.5px] font-bold">
        {copy.title}
      </h2>
      <p className="mt-1.5 max-w-[60ch] text-muted-foreground">{copy.hint}</p>
      {reason === "no_model" && (
        <Button className="mt-3.5" onClick={() => open({ screen: "model" })}>
          {strings.feed.emptyNoModel.action}
        </Button>
      )}
      {reason === "building" && (
        <Button className="mt-3.5" variant="outline" onClick={() => open({ screen: "status" })}>
          {strings.feed.emptyBuilding.action}
        </Button>
      )}
    </section>
  );
}
