import { useId, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SbError } from "@second-brain/plugin-sdk";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Input,
  Label,
  Spinner,
} from "@second-brain/ui";
import { useCore } from "../../core-context";
import { downloadFile } from "../../download";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { SettingRow } from "../Settings/SettingRow";

// The core validates the file before it writes anything, so these two codes leave the data as it was.
const UNCHANGED = new Set(["backup_invalid", "backup_schema_unsupported"]);

export function Restore() {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [picked, setPicked] = useState<File | null>(null);
  const restore = useMutation({
    meta: { sound: 'done' },
    mutationFn: async (file: File) => core.restoreBackup(await file.text()),
    onSuccess: ({ safetyBackup }) => {
      downloadFile(safetyBackup);
      void qc.invalidateQueries();
    },
  });

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    // Cleared, so that picking the same file again after a cancel still fires a change.
    e.currentTarget.value = "";
    if (file) setPicked(file);
  };

  const unchanged = restore.error instanceof SbError && UNCHANGED.has(restore.error.code);

  return (
    <section aria-labelledby="data-restore">
      <SettingRow labelId="data-restore" label={ru["data.restore.title"]} hint={ru["data.restore.note"]}>
        <div className="space-y-1">
          <Label htmlFor={id}>{ru["data.restore.pick"]}</Label>
          <Input
            id={id}
            type="file"
            accept="application/json,.json"
            disabled={restore.isPending}
            onChange={onPick}
          />
        </div>
        <AlertDialog open={picked !== null} onOpenChange={(open) => !open && setPicked(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{ru["data.restore.confirm.title"]}</AlertDialogTitle>
              <AlertDialogDescription>{ru["data.restore.confirm.body"]}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (picked) restore.mutate(picked);
                }}
              >
                {ru["data.restore.confirm.action"]}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {restore.isPending && (
          <p role="status" className="flex items-center gap-2 text-sm">
            <Spinner />
            {ru["state.loading"]}
          </p>
        )}
        {restore.isError && (
          <div role="alert" className="space-y-1">
            <p>{errorText(restore.error)}</p>
            {unchanged && <p>{ru["data.restore.unchanged"]}</p>}
          </div>
        )}
        {restore.isSuccess && (
          <div role="status" className="space-y-1">
            <p>{ru["data.restore.done"]}</p>
            {restore.data.missingPlugins.length > 0 && (
              <p>{ru["data.restore.missing"]!.replace("{list}", restore.data.missingPlugins.join(", "))}</p>
            )}
          </div>
        )}
      </SettingRow>
    </section>
  );
}
