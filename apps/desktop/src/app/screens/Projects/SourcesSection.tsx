import { useId, useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { SourceDto } from "@second-brain/plugin-sdk";
import { Button, Input, Label } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { refreshProjectData } from "./refresh";

export function SourcesSection({ query }: { query: UseQueryResult<SourceDto[]> }) {
  return (
    <section aria-labelledby="projects-sources" className="space-y-4">
      <h2 id="projects-sources" className="text-lg font-semibold">
        {ru["sources.title"]}
      </h2>
      <ScreenState query={query} empty={{ when: query.data?.length === 0, kind: "no_data" }}>
        <ul className="space-y-3">
          {query.data?.map((s) => (
            <SourceRow key={s.id} source={s} />
          ))}
        </ul>
      </ScreenState>
    </section>
  );
}

function SourceRow({ source }: { source: SourceDto }) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [path, setPath] = useState("");
  const { diagnostic } = source;
  const applyPath = useMutation({
    mutationFn: async () => {
      await core.setSourceRoot(source.id, path.trim());
      await core.runSync({ sourceId: source.id });
    },
    onSettled: () => refreshProjectData(qc),
  });
  const sync = useMutation({
    mutationFn: () => core.runSync({ sourceId: source.id }),
    onSettled: () => refreshProjectData(qc),
  });
  const busy = applyPath.isPending || sync.isPending;
  const error = applyPath.error ?? sync.error;

  return (
    <li className="space-y-3 rounded-md border bg-card p-4">
      <p className="font-medium">{source.name}</p>
      <p className="text-sm">
        {ru["sources.root"]} <code>{source.root}</code>
      </p>
      <p className="text-sm">
        {ru["sources.parser"]} {source.parserVersion}
      </p>
      <p className="text-sm">
        {ru["sources.status"]} {ru[`source.status.${diagnostic.status}`]}
      </p>
      {diagnostic.status !== "ok" && (
        <div className="space-y-1 text-sm">
          <p>{ru[`source.diag.${diagnostic.status}`]}</p>
          <p>
            {ru["source.expected"]} {diagnostic.expected}
          </p>
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {ru["sources.lastSuccess"]}{" "}
        {source.lastSuccessAt === null ? ru["sources.lastSuccess.never"] : new Date(source.lastSuccessAt).toLocaleString("ru-RU")}
      </p>
      {source.issues.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{ru["sources.issues"]}</p>
          <ul className="list-disc space-y-1 pl-5">
            {source.issues.map((issue) => (
              <li key={`${issue.kind}-${issue.locator}`}>
                {ru[`source.issue.${issue.kind}`]} <code>{issue.locator}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-1.5 pt-1">
        <Label htmlFor={`${id}-path`}>{ru["source.manual.label"]}</Label>
        <div className="flex max-w-xl flex-wrap gap-2">
          <Input id={`${id}-path`} value={path} onChange={(e) => setPath(e.target.value)} />
          <Button variant="outline" disabled={busy || path.trim() === ""} onClick={() => applyPath.mutate()}>
            {ru["sources.applyPath"]}
          </Button>
        </div>
      </div>
      <div>
        <Button variant="outline" disabled={busy} onClick={() => sync.mutate()}>
          {ru["sources.sync"]}
        </Button>
      </div>
      {error && <p role="alert">{errorText(error)}</p>}
    </li>
  );
}
