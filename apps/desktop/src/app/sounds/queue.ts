import type { CoreStatus } from "@second-brain/plugin-sdk";
import { progressingJobs } from "../queue-progress";
import type { VoiceName } from "./voices";

const MIN_FINISHED = 2;

interface Baseline {
  succeeded: number;
  content: number;
}

// Projects, sessions, messages and cards: what the work leaves behind. A routine sync that finds nothing new
// still runs its import jobs, but these counts do not move.
const contentOf = (s: CoreStatus) => s.counts.projects + s.counts.sessions + s.counts.messages + s.counts.cards;
const baselineOf = (s: CoreStatus): Baseline => ({ succeeded: s.jobCounts.succeeded, content: contentOf(s) });

// Watches the queue summary and says which voice a stretch of work earns when it ends:
// `done` when nothing is left, `stage` when work is left that waits (a missing model, a budget, a retry).
// Silent while paused, and when the work added nothing new.
export class WorkWatch {
  private working = false;
  private baseline: Baseline | null = null;

  observe(s: CoreStatus): VoiceName | null {
    // Paused is not finished: the work stays as it was until the queue runs again.
    if (s.paused) return null;
    if (this.baseline === null) {
      // The first status only sets the baseline; work already running at load counts as working.
      this.baseline = baselineOf(s);
      this.working = progressingJobs(s) > 0;
      return null;
    }
    if (progressingJobs(s) > 0) {
      this.working = true;
      return null;
    }
    if (!this.working) {
      this.baseline = baselineOf(s);
      return null;
    }
    this.working = false;
    // A routine sync queues an import for every session and finishes them all, even when nothing changed: the
    // counts must show new content, and more than one finished job, before anything sounds.
    const finished = s.jobCounts.succeeded - this.baseline.succeeded;
    const grew = finished >= MIN_FINISHED && contentOf(s) > this.baseline.content;
    const left = s.jobCounts.queued + s.jobCounts.running + s.jobCounts.retry_wait > 0;
    this.baseline = baselineOf(s);
    if (!grew) return null;
    return left ? "stage" : "done";
  }
}
