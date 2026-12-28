import { useEffect, useReducer, useRef } from "react";
import type { CoreStatus, JobState } from "@second-brain/plugin-sdk";
import { WAVE_HOLD_MS } from "./sounds/use-waves";

// Jobs that can move now: running ones plus queued ones not blocked by a missing model or exhausted budget.
export function progressingJobs(status: CoreStatus): number {
  return status.jobCounts.running + status.jobCounts.queued - status.blockedCount;
}

// A stage's jobs that are still to count: every state except cancelled. The Status screen and the menu bars share it.
export function stageTotal(counts: Record<JobState, number>): number {
  return counts.queued + counts.running + counts.succeeded + counts.retry_wait + counts.failed;
}

// Which stages are working now. Collect and index follow the imports (one transaction per page), AI follows the cards.
export type StageWork = {
  collect: boolean;
  index: boolean;
  ai: boolean;
  // When the last hold ends, if a stage is only held on (not working by its counts); null otherwise.
  holdEnds: number | null;
};

const IDLE: StageWork = { collect: false, index: false, ai: false, holdEnds: null };

// The one definition of "this stage is working", read by the stepper, the menu bars and the wave sound.
// Counts-based: not paused and (running, or queued and able to run). Imports are never blocked; a card can run
// when it is running or queued and not blocked. A finished job between two polls is work too: the poll cannot see
// a job that began and ended in between, so a rise in succeeded (or new messages) counts from that poll. A new
// import replaces its session's finished job, so succeeded can also fall and rise again: any change counts.
// A stage stays working for WAVE_HOLD_MS after its last sign of work, so a short gap does not flicker.
export class StageWatch {
  private prev: { importSucceeded: number; messages: number; cardSucceeded: number } | null = null;
  private lastSign = { import: -Infinity, card: -Infinity };

  observe(s: CoreStatus, now: number): StageWork {
    const imports = s.jobCountsByType.import;
    const cards = s.jobCountsByType.card;
    const prev = this.prev;
    this.prev = { importSucceeded: imports.succeeded, messages: s.counts.messages, cardSucceeded: cards.succeeded };
    // Pause stops at once: the hold goes with it.
    if (s.paused) {
      this.lastSign = { import: -Infinity, card: -Infinity };
      return IDLE;
    }
    const importsMoved = prev !== null && (imports.succeeded !== prev.importSucceeded || s.counts.messages > prev.messages);
    const cardsMoved = prev !== null && cards.succeeded > prev.cardSucceeded;
    if (imports.running + imports.queued > 0 || importsMoved) this.lastSign.import = now;
    if (cards.running > 0 || cards.queued - s.blockedCount > 0 || cardsMoved) this.lastSign.card = now;
    const importEnds = this.lastSign.import + WAVE_HOLD_MS;
    const cardEnds = this.lastSign.card + WAVE_HOLD_MS;
    const importOn = now < importEnds;
    const cardOn = now < cardEnds;
    // Only a hold alone needs a wake-up: while the counts show work, the next poll shows it anyway.
    const importHeld = importOn && imports.running + imports.queued === 0;
    const cardHeld = cardOn && cards.running === 0 && cards.queued - s.blockedCount <= 0;
    const ends = [importHeld ? importEnds : null, cardHeld ? cardEnds : null].filter((t): t is number => t !== null);
    return { collect: importOn, index: importOn, ai: cardOn, holdEnds: ends.length > 0 ? Math.max(...ends) : null };
  }
}

// The stage work for the current status, re-read on every render and woken when a hold runs out.
export function useStageWork(status: CoreStatus | undefined): StageWork {
  const watch = useRef<StageWatch | null>(null);
  const [tick, wake] = useReducer((n: number) => n + 1, 0);
  const work = status === undefined ? IDLE : (watch.current ??= new StageWatch()).observe(status, Date.now());
  const holdEnds = work.holdEnds;
  useEffect(() => {
    if (holdEnds === null) return;
    const timer = setTimeout(wake, Math.max(0, holdEnds - Date.now()));
    return () => clearTimeout(timer);
  }, [holdEnds, tick]);
  return work;
}
