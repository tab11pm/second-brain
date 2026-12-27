import { useId, useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { SourceDto } from "@second-brain/plugin-sdk";
import { Button, Input } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { SettingRow } from "../Settings/SettingRow";
import { refreshProjectData } from "./refresh";

export function SourcesSection({ query }: { query: UseQueryResult<SourceDto[]> }) {
  return (
    <section aria-label={ru["sources.title"]!}>
      <ScreenState query={query} empty={{ when: query.data?.length === 0, kind: "no_data" }}>
        <ul>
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
    meta: { sound: 'start' },
    mutationFn: async () => {
      await core.setSourceRoot(source.id, path.trim());
      await core.runSync({ sourceId: source.id });
    },
    onSettled: () => refreshProjectData(qc),
  });
  const sync = useMutation({
    meta: { sound: 'start' },
    mutationFn: (opts?: { rescan?: boolean }) => core.runSync({ sourceId: source.id, ...opts }),
    onSettled: () => refreshProjectData(qc),
  });
  const busy = applyPath.isPending || sync.isPending;
  const error = applyPath.error ?? sync.error;

  return (
    <li className="space-y-3 border-t border-border py-6 first:border-t-0 first:pt-0">
      <h2 className="text-[15px] font-bold">{source.name}</h2>
      <p className="text-sm">
        {ru["sources.status"]} {ru[`source.status.${diagnostic.status}`]}
      </p>
      <p className="text-sm">
        {ru["sources.root"]} <code className="font-mono text-[13px] break-all">{source.root}</code>
      </p>
      <p className="text-sm text-muted-foreground">
        {ru["sources.lastSuccess"]}{" "}
        {source.lastSuccessAt === null ? ru["sources.lastSuccess.never"] : new Date(source.lastSuccessAt).toLocaleString("ru-RU")}
      </p>
      {diagnostic.status !== "ok" && (
        <div className="space-y-1 text-sm">
          <p>{ru[`source.diag.${diagnostic.status}`]}</p>
          <p>
            {ru["source.expected"]} {diagnostic.expected}
          </p>
        </div>
      )}
      {source.issues.length > 0 && (
        <div className="space-y-1 text-sm">
          <p className="font-medium">{ru["sources.issues"]}</p>
          <ul className="list-disc space-y-1 pl-5">
            {source.issues.map((issue) => (
              <li key={`${issue.kind}-${issue.locator}`}>
                {ru[`source.issue.${issue.kind}`]} <code className="font-mono text-[13px]">{issue.locator}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <Button variant="outline" disabled={busy} loading={sync.isPending && sync.variables === undefined} onClick={() => sync.mutate()}>
          {ru["sources.sync"]}
        </Button>
        <Button variant="outline" disabled={busy} loading={sync.isPending && sync.variables?.rescan === true} onClick={() => sync.mutate({ rescan: true })}>
          {ru["sources.rescan"]}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{ru["sources.rescan.warning"]}</p>
      {error && <p role="alert" className="text-sm">{errorText(error)}</p>}

      <details open={diagnostic.status !== "ok"} className="pt-1">
        <summary className="cursor-pointer text-sm font-medium">{ru["sources.manual.open"]}</summary>
        <SettingRow label={ru["source.manual.label"]} htmlFor={`${id}-path`}>
          <div className="flex flex-wrap gap-2">
            <Input id={`${id}-path`} value={path} onChange={(e) => setPath(e.target.value)} />
            <Button variant="outline" disabled={busy || path.trim() === ""} loading={applyPath.isPending} onClick={() => applyPath.mutate()}>
              {ru["sources.applyPath"]}
            </Button>
          </div>
        </SettingRow>
      </details>
      <p className="text-xs text-muted-foreground">
        {ru["sources.parser"]} {source.parserVersion}
      </p>
    </li>
  );
}
