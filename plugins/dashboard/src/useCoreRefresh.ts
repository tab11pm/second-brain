import { useEffect, useRef } from "react";
import type { CoreClient } from "@second-brain/plugin-sdk";

export const REFRESH_MS = 1000;

// Calls onRefresh for core events at most once per REFRESH_MS, plus one trailing call for a burst.
export function useCoreRefresh(core: CoreClient, onRefresh: () => void): void {
  const latest = useRef(onRefresh);
  useEffect(() => {
    latest.current = onRefresh;
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = -Infinity;
    const run = () => {
      timer = undefined;
      last = Date.now();
      latest.current();
    };
    const unsubscribe = core.subscribe(() => {
      if (timer !== undefined) return;
      const wait = last + REFRESH_MS - Date.now();
      if (wait <= 0) run();
      else timer = setTimeout(run, wait);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [core]);
}
