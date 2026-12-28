import { useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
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
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from "@second-brain/ui";
import type { DemoFlags, Simulator } from "../../demo/simulator";
import { useCore, useSimulator } from "../core-context";
import { ru } from "../i18n/ru";
import { qk } from "../queries";

const SOURCE_KEYS = [qk.sources, qk.projects, qk.status];
const FLAG_KEYS = ["keyError", "offline", "parserError"] as const;
const SPEEDS = ["1", "5", "0"] as const;

// Demo controls for the simulator. Every label says «демо»: these actions imitate the outside world.
export function DemoPanel() {
  const simulator = useSimulator();
  return simulator === null ? null : <Controls simulator={simulator} />;
}

function Controls({ simulator }: { simulator: Simulator }) {
  const core = useCore();
  const client: QueryClient = useQueryClient();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus() });
  const [open, setOpen] = useState(false);
  const [flags, setFlags] = useState<DemoFlags>(() => simulator.flags());
  const [failed, setFailed] = useState(false);

  const setFlag = <K extends keyof DemoFlags>(k: K, v: DemoFlags[K]) => {
    simulator.setFlag(k, v);
    setFlags(simulator.flags());
  };

  const run = async (action: () => Promise<void>, keys: (readonly unknown[])[]) => {
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
    }
    for (const queryKey of keys) void client.invalidateQueries({ queryKey });
  };

  return (
    <section aria-label={ru["demo.title"]} className="border-t bg-muted/40 px-4 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{ru["demo.title"]}</h2>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls="demo-panel-body"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? ru["demo.collapse"] : ru["demo.expand"]}
        </Button>
      </div>
      <div id="demo-panel-body" className={open ? "mt-2 flex flex-wrap items-end gap-x-6 gap-y-3" : "hidden"}>
        <div className="space-y-1">
          <Label htmlFor="demo-speed">{ru["demo.speed"]}</Label>
          <Select value={String(flags.speed)} onValueChange={(v) => setFlag("speed", Number(v) as DemoFlags["speed"])}>
            <SelectTrigger id="demo-speed" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SPEEDS.map((v) => (
                <SelectItem key={v} value={v}>
                  {ru[`demo.speed.${v}`]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {FLAG_KEYS.map((k) => (
          <div key={k} className="flex items-center gap-2">
            <Switch id={`demo-${k}`} checked={flags[k]} onCheckedChange={(v) => setFlag(k, v)} />
            <Label htmlFor={`demo-${k}`}>{ru[`demo.flag.${k}`]}</Label>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => void run(() => simulator.addNewMessages(), SOURCE_KEYS)}>
          {ru["demo.addMessages"]}
        </Button>
        <Button variant="outline" size="sm" onClick={() => void run(() => simulator.addNewProject(), SOURCE_KEYS)}>
          {ru["demo.addProject"]}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={status.data === undefined}
          onClick={() =>
            void run(
              () => (status.data?.paused ? core.resumeQueue() : core.pauseQueue()),
              [qk.status, qk.jobs],
            )
          }
        >
          {status.data?.paused ? ru["demo.resume"] : ru["demo.pause"]}
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="destructive" size="sm">
              {ru["demo.reset"]}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{ru["demo.reset.title"]}</AlertDialogTitle>
              <AlertDialogDescription>{ru["demo.reset.body"]}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{ru["demo.cancel"]}</AlertDialogCancel>
              <AlertDialogAction onClick={() => void run(() => simulator.resetDemo(), [])}>
                {ru["demo.reset.confirm"]}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {failed && (
          <p role="alert" className="w-full text-destructive">
            {ru["demo.failed"]}
          </p>
        )}
      </div>
    </section>
  );
}
