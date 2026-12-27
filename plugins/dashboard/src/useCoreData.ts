import { useCallback, useEffect, useRef, useState } from "react";
import type { CoreClient } from "@second-brain/plugin-sdk";
import { useCoreRefresh } from "./useCoreRefresh";

export type Phase = "loading" | "error" | "ready";

// Loads one value, reloads it on core events and keeps the last good value when a reload fails.
// `load` must be a module-level function: a new function identity starts a new load.
export function useCoreData<T>(core: CoreClient, load: (core: CoreClient) => Promise<T>) {
  const [state, setState] = useState<{ phase: Phase; data: T | null }>({ phase: "loading", data: null });
  const [attempt, setAttempt] = useState(0);
  // Each load gets a generation; an answer from an older one (unmounted or superseded) is dropped.
  const gen = useRef(0);

  const fetchInto = useCallback(
    (g: number) => {
      load(core).then(
        (data) => {
          if (g === gen.current) setState({ phase: "ready", data });
        },
        () => {
          if (g === gen.current) setState((s) => ({ ...s, phase: "error" }));
        },
      );
    },
    [core, load],
  );

  useEffect(() => {
    const g = ++gen.current;
    setState((s) => (s.phase === "error" ? { ...s, phase: "loading" } : s));
    fetchInto(g);
    return () => {
      gen.current++;
    };
  }, [fetchInto, attempt]);

  useCoreRefresh(core, () => fetchInto(gen.current));

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const update = useCallback((change: (data: T) => T) => {
    setState((s) => (s.data === null ? s : { ...s, data: change(s.data) }));
  }, []);
  return { ...state, retry, update };
}
