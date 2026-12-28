import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SourceDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { SettingRow } from "../Settings/SettingRow";
import { refreshProjectData } from "./refresh";

// Sessions excluded with «Удалить и исключить» stay out of the import until the exclusion is removed (§9.2).
export function ExclusionsSection({ sources }: { sources: SourceDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  const tombstones = useQuery({ queryKey: qk.tombstones, queryFn: () => core.listTombstones() });
  const remove = useMutation({
    meta: { sound: 'remove' },
    mutationFn: (id: string) => core.removeTombstone(id),
    onSettled: () => refreshProjectData(qc),
  });

  return (
    <section aria-labelledby="projects-exclusions" className="space-y-2">
      <h2 id="projects-exclusions" className="text-[15px] font-bold">
        {ru["exclusions.title"]}
      </h2>
      <p className="text-sm text-muted-foreground">{ru["exclusions.hint"]}</p>
      <ScreenState query={tombstones}>
        {tombstones.data?.length === 0 ? (
          <p className="pt-2 text-sm">{ru["exclusions.none"]}</p>
        ) : (
          <ul>
            {tombstones.data?.map((t) => {
              const source = sources.find((s) => s.id === t.sourceId);
              return (
                <li key={t.id}>
                  <SettingRow
                    label={
                      <>
                        {ru["exclusions.session"]} <code className="font-mono text-[13px]">{t.externalId}</code>
                      </>
                    }
                    hint={
                      <>
                        {source && <>{source.name} · </>}
                        {ru["exclusions.created"]} {new Date(t.createdAt).toLocaleString("ru-RU")}
                      </>
                    }
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={remove.isPending}
                      loading={remove.isPending && remove.variables === t.id}
                      onClick={() => remove.mutate(t.id)}
                    >
                      {ru["exclusions.remove"]}
                    </Button>
                  </SettingRow>
                </li>
              );
            })}
          </ul>
        )}
      </ScreenState>
      {remove.isError && <p role="alert" className="text-sm">{errorText(remove.error)}</p>}
    </section>
  );
}
