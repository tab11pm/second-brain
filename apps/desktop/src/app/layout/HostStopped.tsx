import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@second-brain/ui";
import type { SbBridge } from "@second-brain/core-host/bridge";
import { useShell } from "../core-context";
import { ru } from "../i18n/ru";

// Electron only: the core process died. The dialog cannot be dismissed; restarting is the only way on.
export function HostStopped() {
  const shell = useShell();
  if (shell === null) return null;
  return <StoppedDialog core={shell.core} />;
}

function StoppedDialog({ core }: { core: SbBridge["core"] }) {
  const [stopped, setStopped] = useState<{ code: number | null } | null>(null);
  const restartRef = useRef<HTMLButtonElement>(null);
  useEffect(
    () => core.onHostState((s) => setStopped(s.state === "stopped" ? { code: s.code } : null)),
    [core],
  );
  return (
    <AlertDialog open={stopped !== null}>
      <AlertDialogContent
        onEscapeKeyDown={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          restartRef.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{ru["host.stopped.title"]}</AlertDialogTitle>
          <AlertDialogDescription>
            {ru["host.stopped.body"]!.replace("{code}", String(stopped?.code ?? "—"))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction ref={restartRef} onClick={() => void core.restartHost()}>
            {ru["host.stopped.restart"]}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
