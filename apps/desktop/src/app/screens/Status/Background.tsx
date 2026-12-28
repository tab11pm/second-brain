import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CloseAction, SbBridge } from "@second-brain/core-host/bridge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@second-brain/ui";
import { useShell } from "../../core-context";
import { ru } from "../../i18n/ru";
import { SettingRow } from "../Settings/SettingRow";

const CLOSE_ACTION_KEY = ["shell", "closeAction"];

// Electron only: what closing the window does. Empty until the user has chosen once.
export function Background() {
  const shell = useShell();
  if (shell === null) return null;
  return <Choice shell={shell} />;
}

function Choice({ shell }: { shell: SbBridge }) {
  const qc = useQueryClient();
  const current = useQuery({ queryKey: CLOSE_ACTION_KEY, queryFn: () => shell.shell.getCloseAction() });
  const save = useMutation({
    meta: { sound: 'done' },
    mutationFn: (a: CloseAction) => shell.shell.setCloseAction(a),
    onSettled: () => void qc.invalidateQueries({ queryKey: CLOSE_ACTION_KEY }),
  });
  return (
    <SettingRow label={ru["background.title"]} htmlFor="background-choice">
      <Select value={current.data ?? ""} onValueChange={(v) => save.mutate(v as CloseAction)}>
        <SelectTrigger id="background-choice" className="w-full">
          <SelectValue placeholder={ru["background.unset"]} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="background">{ru["background.stay"]}</SelectItem>
          <SelectItem value="quit">{ru["background.quit"]}</SelectItem>
        </SelectContent>
      </Select>
    </SettingRow>
  );
}
