import { useEffect, useRef } from "react";
import { useSounds } from "./context";

// A queue that goes quiet for one poll keeps the waves for this long; a pause does not wait.
export const WAVE_HOLD_MS = 4000;
// The status poll interval (Status.tsx POLL_MS): the last poll that could have seen work is one poll before the end.
export const WAVE_POLL_GAP_MS = 1000;

// Called with what the stepper animates. Runs on every render, because the screen re-renders on each status poll:
// the hold counts from the last render that saw work.
export function useWaves(working: boolean, paused: boolean): void {
  const { setWaves } = useSounds();
  const lastWorkingAt = useRef(-Infinity);
  const wasWorking = useRef(false);
  useEffect(() => {
    if (paused) {
      wasWorking.current = false;
      setWaves(false);
      return;
    }
    if (working) {
      lastWorkingAt.current = Date.now();
      setWaves(true);
    } else if (wasWorking.current) {
      // The render that sees the work end: no render ran while it went on, so the last working poll is one poll back.
      lastWorkingAt.current = Math.max(lastWorkingAt.current, Date.now() - WAVE_POLL_GAP_MS);
    }
    wasWorking.current = working;
    if (working) return;
    const left = lastWorkingAt.current + WAVE_HOLD_MS - Date.now();
    if (left <= 0) {
      setWaves(false);
      return;
    }
    const timer = setTimeout(() => setWaves(false), left);
    return () => clearTimeout(timer);
  });
  // Leaving the screen stops the waves: they never follow the user to another screen.
  useEffect(() => () => setWaves(false), [setWaves]);
}
