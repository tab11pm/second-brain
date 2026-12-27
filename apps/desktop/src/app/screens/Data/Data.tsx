import { useMutation } from "@tanstack/react-query";
import type { FileDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore, useShell } from "../../core-context";
import { downloadFile } from "../../download";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { useRouteFocus } from "../../use-route-focus";
import { SettingRow } from "../Settings/SettingRow";
import { Restore } from "./Restore";
import { DesktopBackup } from "./DesktopBackup";
import { DesktopRestore } from "./DesktopRestore";
import { ResetDemo } from "./ResetDemo";

export function Data() {
  const ref = useRouteFocus();
  const core = useCore();
  const shell = useShell();
  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h1 ref={ref} tabIndex={-1}>
          {ru["nav.data"]}
        </h1>
        <p className="text-[15px] text-muted-foreground">{ru["data.lead"]}</p>
      </div>
      <section aria-labelledby="data-backup">
        <SettingRow
          labelId="data-backup"
          label={ru["data.backup.title"]}
          hint={
            <>
              <span className="block">{ru["data.backup.note"]}</span>
              <span className="block">{ru["data.backup.deleteNote"]}</span>
            </>
          }
        >
          {shell?.shell.saveBackup ? <DesktopBackup save={shell.shell.saveBackup} /> : <SaveButton label={ru["data.backup.create"]!} save={() => core.createBackup()} />}
        </SettingRow>
      </section>
      {shell?.shell.restoreBackup ? <DesktopRestore restore={shell.shell.restoreBackup} /> : <Restore />}
      <section aria-labelledby="data-export">
        <SettingRow labelId="data-export" label={ru["data.export.title"]} hint={ru["data.export.hint"]}>
          <div className="flex flex-wrap gap-4">
            <SaveButton label={ru["data.export.json"]!} save={() => core.exportData("json")} />
            <SaveButton label={ru["data.export.markdown"]!} save={() => core.exportData("markdown")} />
          </div>
        </SettingRow>
      </section>
      <ResetDemo />
    </section>
  );
}

// Asks the core for a file and saves it; a failure is shown next to the button that caused it.
function SaveButton({ label, save }: { label: string; save: () => Promise<FileDto> }) {
  const file = useMutation({ meta: { sound: 'done' }, mutationFn: save, onSuccess: (f) => downloadFile(f) });
  return (
    <div className="space-y-2">
      <Button variant="outline" disabled={file.isPending} loading={file.isPending} onClick={() => file.mutate()}>
        {label}
      </Button>
      {file.isError && <p role="alert">{errorText(file.error)}</p>}
    </div>
  );
}
