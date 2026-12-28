import { useEffect } from "react";
import { useSounds } from "./context";

// A queue that goes quiet keeps the waves for this long. The hold itself runs in StageWatch (queue-progress.ts),
// which reads this constant; the waves only follow its result.
export const WAVE_HOLD_MS = 4000;

// Called with whether any stage is working (already held and paused, see StageWatch). Leaving the screen stops the
// waves: they never follow the user to another screen.
export function useWaves(working: boolean): void {
  const { setWaves } = useSounds();
  useEffect(() => {
    setWaves(working);
  }, [working, setWaves]);
  useEffect(() => () => setWaves(false), [setWaves]);
}
