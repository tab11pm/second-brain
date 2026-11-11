import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SourceDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { refreshProjectData } from "./refresh";

// Sessions excluded with «Удалить и исключить» stay out of the import until the exclusion is removed (§9.2).
export function ExclusionsSection({ sources }: { sources: SourceDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  const tombstones = useQuery({ queryKey: qk.tombstones, queryFn: () => core.listTombstones() });
  const remove = useMutation({
    mutationFn: (id: string) => core.removeTombstone(id),
    onSettled: () => refreshProjectData(qc),
  });

  return (
    <section aria-labelledby="projects-exclusions" className="space-y-4">
      <h2 id="projects-exclusions" className="text-lg font-semibold">
        {ru["exclusions.title"]}
      </h2>
      <p className="text-sm">{ru["exclusions.hint"]}</p>
      <ScreenState query={tombstones}>
        {tombstones.data?.length === 0 ? (
          <p>{ru["exclusions.none"]}</p>
        ) : (
          <ul className="space-y-3">
            {tombstones.data?.map((t) => {
              const source = sources.find((s) => s.id === t.sourceId);
              return (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-card p-4">
                  <div className="space-y-1 text-sm">
                    <p>
                      {ru["exclusions.session"]} <code>{t.externalId}</code>
                    </p>
                    <p className="text-muted-foreground">
                      {source && <>{source.name} · </>}
                      {ru["exclusions.created"]} {new Date(t.createdAt).toLocaleString("ru-RU")}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(t.id)}>
                    {ru["exclusions.remove"]}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </ScreenState>
      {remove.isError && <p role="alert">{errorText(remove.error)}</p>}
    </section>
  );
}
