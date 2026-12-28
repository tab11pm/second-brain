import type { CoreStatus } from "@second-brain/plugin-sdk";
import { progressingJobs } from "../queue-progress";
import type { VoiceName } from "./voices";

const MIN_FINISHED = 2;

// Projects, sessions, messages and cards: what the work leaves behind. A routine sync that finds nothing new
// still runs its import jobs, but these counts do not move.
const contentOf = (s: CoreStatus) => s.counts.projects + s.counts.sessions + s.counts.messages + s.counts.cards;

// Watches the queue summary and says which voice a stretch of work earns when it ends:
// `done` when nothing is left, `stage` when work is left that waits (a missing model, a budget, a retry).
// Silent while paused, and when the work added nothing new.
export class WorkWatch {
  private working = false;
  private baseline = -1;
  // succeeded at the last status. A new import replaces its session's finished job, so succeeded can fall and
  // rise again: only the rises count as finished work, summed over the stretch.
  private seen = 0;
  private finished = 0;

  observe(s: CoreStatus): VoiceName | null {
    // Paused is not finished: the work stays as it was until the queue runs again.
    if (s.paused) return null;
    const rose = Math.max(0, s.jobCounts.succeeded - this.seen);
    this.seen = s.jobCounts.succeeded;
    if (this.baseline < 0) {
      // The first status only sets the baseline; work already running at load counts as working.
      this.baseline = contentOf(s);
      this.working = progressingJobs(s) > 0;
      return null;
    }
    if (progressingJobs(s) > 0) {
      this.finished = (this.working ? this.finished : 0) + rose;
      this.working = true;
      return null;
    }
    if (!this.working) {
      this.baseline = contentOf(s);
      return null;
    }
    this.working = false;
    // A routine sync queues an import for every session and finishes them all, even when nothing changed: the
    // counts must show new content, and more than one finished job, before anything sounds.
    const finished = this.finished + rose;
    const grew = finished >= MIN_FINISHED && contentOf(s) > this.baseline;
    const left = s.jobCounts.queued + s.jobCounts.running + s.jobCounts.retry_wait > 0;
    this.baseline = contentOf(s);
    if (!grew) return null;
    return left ? "stage" : "done";
  }
}
