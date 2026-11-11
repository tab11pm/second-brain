import { Fragment } from "react";
import { Link, type To } from "react-router";
import type { ProjectDto, SearchHit, SearchPage, SourceDto } from "@second-brain/plugin-sdk";
import { Badge, Button } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { localDate } from "./format";
import { markSegments } from "./snippet";

export function ResultList({
  page,
  sources,
  projects,
  hrefFor,
  onNext,
}: {
  page: SearchPage;
  sources: SourceDto[];
  projects: ProjectDto[];
  hrefFor: (id: string) => To;
  onNext: (cursor: string) => void;
}) {
  return (
    <div className="space-y-4">
      <p role="status">{ru["search.total"]!.replace("{n}", String(page.total))}</p>
      <ol className="space-y-3">
        {page.items.map((hit) => (
          <ResultItem
            key={`${hit.kind}-${hit.id}`}
            hit={hit}
            sourceName={sources.find((s) => s.id === hit.sourceId)?.name}
            projectName={projects.find((p) => p.id === hit.projectId)?.displayName}
            to={hrefFor(hit.id)}
          />
        ))}
      </ol>
      {page.hasMore && page.cursor !== null && (
        <Button variant="outline" onClick={() => onNext(page.cursor as string)}>
          {ru["search.next"]}
        </Button>
      )}
    </div>
  );
}

function ResultItem({
  hit,
  sourceName,
  projectName,
  to,
}: {
  hit: SearchHit;
  sourceName: string | undefined;
  projectName: string | undefined;
  to: To;
}) {
  return (
    <li className="space-y-1 rounded-md border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to={to} className="font-medium underline underline-offset-4">
          {hit.title}
        </Link>
        {hit.aiGenerated && <Badge variant="secondary">{ru["search.ai"]}</Badge>}
        {hit.superseded && <Badge variant="outline">{ru["search.superseded"]}</Badge>}
      </div>
      <p className="text-sm">
        {markSegments(hit.snippet, hit.highlights).map((s, i) =>
          s.mark ? (
            <mark key={i} className="rounded-sm bg-amber-300/30 text-foreground">{s.text}</mark>
          ) : <Fragment key={i}>{s.text}</Fragment>,
        )}
      </p>
      <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">
        <span>{ru[`search.type.${hit.kind}`]}</span>
        {sourceName && <span>{sourceName}</span>}
        {projectName && <span>{projectName}</span>}
        <span>{localDate(hit.eventAt)}</span>
      </p>
    </li>
  );
}
