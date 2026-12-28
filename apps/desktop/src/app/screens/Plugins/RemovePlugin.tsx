import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PluginDto } from "@second-brain/plugin-sdk";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Checkbox,
  Label,
} from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { refreshPlugins } from "./refresh";

// Knowledge stays unless the user ticks the separate delete-data box (PLG-03).
export function RemovePlugin({ plugin: p }: { plugin: PluginDto }) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const [deleteData, setDeleteData] = useState(false);
  const remove = useMutation({
    meta: { sound: 'remove' },
    mutationFn: (withData: boolean) => core.removePlugin(p.id, { deleteData: withData }),
    onSettled: () => refreshPlugins(qc),
  });

  return (
    <>
      <AlertDialog onOpenChange={(open) => {
          if (open) setDeleteData(false);
        }}>
        <AlertDialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            disabled={remove.isPending}
            loading={remove.isPending}
            aria-label={`${ru["plugins.remove"]}: ${p.name}`}
          >
            {ru["plugins.remove"]}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ru["plugins.remove.title"]}</AlertDialogTitle>
            <AlertDialogDescription>{ru["plugins.remove.body"]}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex items-start gap-2">
            <Checkbox id={id} checked={deleteData} onCheckedChange={(v) => setDeleteData(v === true)} />
            <Label htmlFor={id}>{ru["plugins.remove.data"]}</Label>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{ru["action.cancel"]}</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate(deleteData)}>{ru["plugins.remove"]}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {remove.isError && <p role="alert">{errorText(remove.error)}</p>}
    </>
  );
}
