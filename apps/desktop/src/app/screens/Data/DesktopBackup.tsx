import { useMutation } from "@tanstack/react-query";
import { Button } from "@second-brain/ui";
import type { SnapshotOperation } from "@second-brain/core-host/bridge";
import { ru } from "../../i18n/ru";

export function DesktopBackup({ save }: { save: () => Promise<SnapshotOperation> }) {
  const backup = useMutation({ meta: { sound: 'done' }, mutationFn: save });
  const bytes = backup.data && "ok" in backup.data && backup.data.ok && "sizeBytes" in backup.data.result ? backup.data.result.sizeBytes : null;
  const success = bytes === null ? null : `${ru["data.backup.saved"]} ${bytes.toLocaleString("ru-RU")} ${ru["data.backup.bytes"]}`;
  return (
    <div className="space-y-2">
      <Button variant="outline" disabled={backup.isPending} loading={backup.isPending} onClick={() => backup.mutate()}>{ru["data.backup.create"]}</Button>
      {backup.isError && <p role="alert">{backup.error.message}</p>}
      {backup.data && "ok" in backup.data && !backup.data.ok && <p role="alert">{backup.data.message}</p>}
      {success && <p role="status">{success}</p>}
    </div>
  );
}
