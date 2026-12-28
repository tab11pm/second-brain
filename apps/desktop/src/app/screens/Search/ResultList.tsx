import { Fragment, useId } from "react";
import { Link, type To } from "react-router";
import type { ProjectDto, SearchHit, SearchPage, SourceDto } from "@second-brain/plugin-sdk";
import { Button, cn } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { localDate } from "./format";
import { fitSnippet, markSegments, type Segment } from "./snippet";

export function ResultList({
  page,
  sources,
  projects,
  selectedId,
  hrefFor,
  onNext,
}: {
  page: SearchPage;
  sources: SourceDto[];
  projects: ProjectDto[];
  selectedId: string | undefined;
  hrefFor: (id: string) => To;
  onNext: (cursor: string) => void;
}) {
  return (
    <div className="panel flex min-h-0 w-[310px] shrink-0 flex-col overflow-auto rounded-[18px] p-2 max-[1179px]:w-[290px]">
      <ol aria-label={ru["search.results"]!} className="space-y-0.5">
        {page.items.map((hit) => (
          <ResultItem
            key={`${hit.kind}-${hit.id}`}
            hit={hit}
            selected={hit.id === selectedId}
            sourceName={sources.find((s) => s.id === hit.sourceId)?.name}
            projectName={projects.find((p) => p.id === hit.projectId)?.displayName}
            to={hrefFor(hit.id)}
          />
        ))}
      </ol>
      {page.hasMore && page.cursor !== null && (
        <Button variant="outline" className="mt-2 self-center" onClick={() => onNext(page.cursor as string)}>
          {ru["search.next"]}
        </Button>
      )}
    </div>
  );
}

function ResultItem({
  hit,
  selected,
  sourceName,
  projectName,
  to,
}: {
  hit: SearchHit;
  selected: boolean;
  sourceName: string | undefined;
  projectName: string | undefined;
  to: To;
}) {
  const titleId = useId();
  // A message title is the message's first characters, so it overlaps the snippet. The text is shown once:
  // the title takes the marks when it holds the snippet; when the snippet holds the title, the marked snippet
  // is the visible line and the title stays as the accessible name.
  const message = hit.kind === "message";
  const titleHoldsSnippet = message && hit.title.includes(hit.snippet);
  const snippetHoldsTitle = message && !titleHoldsSnippet && hit.snippet.includes(hit.title);
  const offset = titleHoldsSnippet ? hit.title.indexOf(hit.snippet) : 0;
  const titleSegments = markSegments(
    hit.title,
    titleHoldsSnippet ? hit.highlights.map(([s, e]): [number, number] => [s + offset, e + offset]) : [],
  );
  // The visible snippet is cut to a window around its first match, so the match is inside the two lines.
  const fitted = fitSnippet(hit.snippet, hit.highlights);
  const snippetSegments = markSegments(fitted.text, fitted.highlights);
  const origin = [projectName, sourceName].filter(Boolean).join(", ");
  return (
    <li>
      <Link
        to={to}
        aria-labelledby={titleId}
        aria-current={selected ? "true" : undefined}
        className={cn("block space-y-1 rounded-[13px] px-3 py-2.5 hover:bg-accent", selected && "bg-selected")}
      >
        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <span>{ru[`search.type.${hit.kind}`]}</span>
          {hit.aiGenerated && <span>{ru["search.ai"]}</span>}
          {hit.superseded && <span>{ru["search.superseded"]}</span>}
          <span className="ml-auto">{localDate(hit.eventAt)}</span>
        </span>
        {snippetHoldsTitle ? (
          <>
            <span id={titleId} className="sr-only">
              {hit.title}
            </span>
            <span className="line-clamp-2 font-semibold">
              <Marked segments={snippetSegments} />
            </span>
          </>
        ) : (
          <span id={titleId} className="block font-semibold">
            <Marked segments={titleSegments} />
          </span>
        )}
        {!titleHoldsSnippet && !snippetHoldsTitle && (
          <span className="line-clamp-2 text-sm">
            <Marked segments={snippetSegments} />
          </span>
        )}
        {origin && <span className="block text-xs text-muted-foreground">{origin}</span>}
      </Link>
    </li>
  );
}

// Highlighted text: marks are text nodes wrapped in <mark>, never markup from the core.
function Marked({ segments }: { segments: Segment[] }) {
  return segments.map((s, i) =>
    s.mark ? (
      <mark key={i} className="bg-mark/20 text-mark-foreground underline decoration-mark decoration-2 underline-offset-2">
        {s.text}
      </mark>
    ) : (
      <Fragment key={i}>{s.text}</Fragment>
    ),
  );
}
