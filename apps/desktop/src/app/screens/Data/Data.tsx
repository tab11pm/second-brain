import { useMutation } from "@tanstack/react-query";
import type { FileDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { downloadFile } from "../../download";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { useRouteFocus } from "../../use-route-focus";
import { Restore } from "./Restore";
import { ResetDemo } from "./ResetDemo";

export function Data() {
  const ref = useRouteFocus();
  const core = useCore();
  return (
    <section className="max-w-2xl space-y-8">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.data"]}
      </h1>
      <section aria-labelledby="data-backup" className="space-y-3 rounded-md border bg-card p-4">
        <h2 id="data-backup" className="font-semibold">
          {ru["data.backup.title"]}
        </h2>
        <p className="text-muted-foreground">{ru["data.backup.note"]}</p>
        <p className="text-muted-foreground">{ru["data.backup.deleteNote"]}</p>
        <SaveButton label={ru["data.backup.create"]!} save={() => core.createBackup()} />
      </section>
      <Restore />
      <section aria-labelledby="data-export" className="space-y-3 rounded-md border bg-card p-4">
        <h2 id="data-export" className="font-semibold">
          {ru["data.export.title"]}
        </h2>
        <div className="flex flex-wrap gap-4">
          <SaveButton label={ru["data.export.json"]!} save={() => core.exportData("json")} />
          <SaveButton label={ru["data.export.markdown"]!} save={() => core.exportData("markdown")} />
        </div>
      </section>
      <ResetDemo />
    </section>
  );
}

// Asks the core for a file and saves it; a failure is shown next to the button that caused it.
function SaveButton({ label, save }: { label: string; save: () => Promise<FileDto> }) {
  const file = useMutation({ mutationFn: save, onSuccess: (f) => downloadFile(f) });
  return (
    <div className="space-y-2">
      <Button variant="outline" disabled={file.isPending} onClick={() => file.mutate()}>
        {label}
      </Button>
      {file.isError && <p role="alert">{errorText(file.error)}</p>}
    </div>
  );
}
