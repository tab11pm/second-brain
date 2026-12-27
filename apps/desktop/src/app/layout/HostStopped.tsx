import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@second-brain/ui";
import type { HostState, SbBridge } from "@second-brain/core-host/bridge";
import { useShell } from "../core-context";
import { ru } from "../i18n/ru";
import { TitleBar } from "./TitleBar";

// Electron only: the core process died. The dialog cannot be dismissed; restarting is the only way on.
export function HostStopped() {
  const shell = useShell();
  if (shell === null) return null;
  return <StoppedDialog core={shell.core} />;
}

function StoppedDialog({ core }: { core: SbBridge["core"] }) {
  const [stopped, setStopped] = useState<Extract<HostState, { state: "stopped" }> | null>(null);
  const [safeMode, setSafeMode] = useState(false);
  const restartRef = useRef<HTMLButtonElement>(null);
  const descriptionRef = useRef<HTMLSpanElement>(null);
  const client = useQueryClient();
  useEffect(() => {
    let wasStopped = false;
    return core.onHostState((s) => {
      setStopped(s.state === "stopped" ? s : null);
      setSafeMode(s.state === "running" && s.safeMode === true);
      if (s.state === "stopped") wasStopped = true;
      // Screens must refetch after the host restarts.
      else if (wasStopped) {
        wasStopped = false;
        void client.invalidateQueries();
      }
    });
  }, [core, client]);
  return (
    <>
      {/* The dialog overlay covers the shell's title bar; this copy stays on top so the window can still be moved. */}
      {stopped !== null && <div className="fixed inset-x-0 top-0 z-[60] bg-background"><TitleBar search={false} /></div>}
      {/* Rendered by Shell right below the title bar, in the normal flow. */}
      {safeMode && <div role="status" className="mx-2.5 mt-1 flex shrink-0 items-center justify-between gap-3 rounded-xl border border-control-border bg-card px-4 py-2 text-sm">
        <span>{ru["host.safeMode.banner"]!}</span>
        <Button size="sm" variant="outline" onClick={() => void core.restartHost("normal")}>{ru["host.safeMode.normal"]!}</Button>
      </div>}
      <AlertDialog open={stopped !== null}>
      <AlertDialogContent
        data-sound="error"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (stopped?.database ? descriptionRef.current : restartRef.current)?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{ru["host.stopped.title"]!}</AlertDialogTitle>
          <AlertDialogDescription>
            {stopped?.database
              ? <><span ref={descriptionRef} tabIndex={-1}>{ru[`host.database.${stopped.database.code}`]}</span><br />{ru["host.database.path"]!.replace("{path}", stopped.database.path)}</>
              : ru["host.stopped.body"]!.replace("{code}", String(stopped?.code ?? "—"))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!stopped?.database && <AlertDialogFooter>
          <AlertDialogAction ref={restartRef} onClick={() => void core.restartHost("safe")}>
            {ru["host.stopped.safeRestart"]!}
          </AlertDialogAction>
          <Button variant="outline" onClick={() => void core.restartHost("normal")}>{ru["host.stopped.normalRestart"]!}</Button>
        </AlertDialogFooter>}
      </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
