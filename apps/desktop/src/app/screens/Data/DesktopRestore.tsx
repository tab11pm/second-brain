import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@second-brain/ui";
import type { SnapshotOperation } from "@second-brain/core-host/bridge";
import { ru } from "../../i18n/ru";
import { SettingRow } from "../Settings/SettingRow";

export function DesktopRestore({ restore }: { restore: () => Promise<SnapshotOperation> }) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    meta: { sound: 'done' },
    mutationFn: restore,
    onSuccess: (result) => { if ("ok" in result && result.ok) void queryClient.invalidateQueries(); },
  });
  const result = mutation.data;
  const missing = result && "ok" in result && result.ok && "missingPlugins" in result.result ? result.result.missingPlugins : [];
  return (
    <section aria-labelledby="data-restore">
      <SettingRow labelId="data-restore" label={ru["data.restore.title"]} hint={ru["data.restore.note"]}>
        <Button variant="outline" disabled={mutation.isPending} loading={mutation.isPending} onClick={() => mutation.mutate()}>{ru["data.restore.pick"]}</Button>
        {mutation.isError && <p role="alert">{mutation.error.message}</p>}
        {result && "ok" in result && !result.ok && <p role="alert">{result.message}</p>}
        {result && "ok" in result && result.ok && <div role="status" className="space-y-1">
          <p>{ru["data.restore.done"]}</p>
          {missing.length > 0 && <p>{ru["data.restore.missing"]!.replace("{list}", missing.join(", "))}</p>}
        </div>}
      </SettingRow>
    </section>
  );
}
