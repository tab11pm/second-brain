import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCore } from "../core-context";
import { qk } from "../queries";
import { useSounds } from "./context";
import { WorkWatch } from "./queue";

// The queue summary is polled by the menu (WorkSummary); this observer shares that query and polls nothing itself.
// The summary is a few numbers: no job list is read here.
const THROTTLE_MS = 10_000;

// Background work sounds at its end only: never per job, never on the first load, not while hidden, and at most
// one every 10 s (a transition inside the window is dropped).
export function BackgroundSounds() {
  const core = useCore();
  const sounds = useSounds();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus() });
  const watch = useRef<WorkWatch | null>(null);
  const lastPlayedAt = useRef(-Infinity);

  useEffect(() => {
    const s = status.data;
    if (s === undefined) return;
    watch.current ??= new WorkWatch();
    const voice = watch.current.observe(s);
    const now = Date.now();
    if (voice === null || document.visibilityState === "hidden" || now - lastPlayedAt.current < THROTTLE_MS) return;
    lastPlayedAt.current = now;
    sounds.background(voice);
  }, [status.data, sounds]);

  return null;
}
