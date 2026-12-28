import { useId, useState } from "react";
import { useMutation, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import type { SourceDto } from "@second-brain/plugin-sdk";
import { Button, Input, Label } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { discover } from "./wizard";

export function SourcesStep({ query }: { query: UseQueryResult<SourceDto[]> }) {
  const simulator = useSimulator();
  return (
    <div className="space-y-4">
      <p>{simulator !== null ? ru["welcome.storage"] : ru["welcome.storage.app"]}</p>
      <ScreenState query={query} empty={{ when: query.data?.length === 0, kind: "no_data" }}>
        <ul className="space-y-3">
          {query.data?.map((s) => (
            <SourceRow key={s.id} source={s} />
          ))}
        </ul>
      </ScreenState>
    </div>
  );
}

function SourceRow({ source }: { source: SourceDto }) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [path, setPath] = useState("");
  const { diagnostic } = source;
  const check = useMutation({
    meta: { sound: 'done' },
    mutationFn: async () => {
      await core.setSourceRoot(source.id, path.trim());
      await discover(core);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.sources });
      void qc.invalidateQueries({ queryKey: qk.projects });
    },
  });

  return (
    <li className="space-y-2 rounded-md border p-4">
      <p className="font-medium">{source.name}</p>
      <p className="text-sm">
        {ru["sources.root"]} <code>{source.root}</code>
      </p>
      <p className="text-sm">
        {ru["sources.status"]} {ru[`source.status.${diagnostic.status}`]}
      </p>
      <p className="text-sm text-muted-foreground">
        {ru["source.sessions"]} {source.sessionCount}
      </p>

      {diagnostic.status !== "ok" && (
        <div className="space-y-2 pt-1">
          <p className="text-sm">{diagnostic.message}</p>
          <p className="text-sm">
            {ru["source.expected"]} {diagnostic.expected}
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-path`}>{ru["source.manual.label"]}</Label>
            <div className="flex max-w-xl gap-2">
              <Input id={`${id}-path`} value={path} onChange={(e) => setPath(e.target.value)} />
              <Button
                variant="outline"
                disabled={path.trim() === "" || check.isPending}
                loading={check.isPending}
                onClick={() => check.mutate()}
              >
                {ru["source.manual.check"]}
              </Button>
            </div>
          </div>
          {check.isError && <p role="alert">{errorText(check.error)}</p>}
        </div>
      )}
    </li>
  );
}
