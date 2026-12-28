import { describe, expect, it } from "vitest";
import type { CoreStatus, JobState } from "@second-brain/plugin-sdk";
import { StageWatch } from "./queue-progress";
import { WAVE_HOLD_MS } from "./sounds/use-waves";

const zero = (): Record<JobState, number> => ({ queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 });

// A status poll. `over` sets the counts that matter; the rest stay zero.
function poll(over: {
  paused?: boolean;
  blockedCount?: number;
  imports?: Partial<Record<JobState, number>>;
  cards?: Partial<Record<JobState, number>>;
  messages?: number;
}): CoreStatus {
  const imports = { ...zero(), ...over.imports };
  const cards = { ...zero(), ...over.cards };
  return {
    paused: over.paused ?? false,
    providerConfigured: true,
    jobCounts: { ...zero(), queued: imports.queued + cards.queued, running: imports.running + cards.running, succeeded: imports.succeeded + cards.succeeded, retry_wait: imports.retry_wait + cards.retry_wait, failed: 0, cancelled: 0 },
    jobCountsByType: { import: imports, card: cards },
    blockedCount: over.blockedCount ?? 0,
    lastImportAt: null,
    lastErrors: [],
    counts: { projects: 1, sessions: 2, messages: over.messages ?? 0, cards: 0 },
  };
}

describe("StageWatch: one definition of a working stage", () => {
  it("AI stays working while running cards go on, even with a blocked card among them", () => {
    const w = new StageWatch();
    const work = w.observe(poll({ blockedCount: 1, cards: { running: 15, queued: 10 } }), 0);
    expect(work.ai).toBe(true);
    expect(work.collect).toBe(false);
    expect(work.index).toBe(false);
  });

  it("AI is not working when every queued card is blocked and none runs", () => {
    const work = new StageWatch().observe(poll({ blockedCount: 10, cards: { queued: 10 } }), 0);
    expect(work.ai).toBe(false);
  });

  it("retry_wait left on its own is not working", () => {
    const work = new StageWatch().observe(poll({ cards: { retry_wait: 3 }, imports: { retry_wait: 1 } }), 0);
    expect(work.ai).toBe(false);
    expect(work.collect).toBe(false);
    expect(work.index).toBe(false);
  });

  it("imports are never blocked: queued imports keep collect and index working", () => {
    const work = new StageWatch().observe(poll({ blockedCount: 4, imports: { queued: 5 } }), 0);
    expect(work.collect).toBe(true);
    expect(work.index).toBe(true);
    expect(work.ai).toBe(false);
  });

  it("an import that begins and ends between two polls shows as work on the poll that saw it, then holds", () => {
    const w = new StageWatch();
    expect(w.observe(poll({ imports: { succeeded: 0 } }), 0)).toMatchObject({ collect: false, index: false });
    const seen = w.observe(poll({ imports: { succeeded: 1 }, messages: 40 }), 1000);
    expect(seen).toMatchObject({ collect: true, index: true });
    expect(w.observe(poll({ imports: { succeeded: 1 }, messages: 40 }), 1000 + WAVE_HOLD_MS - 1)).toMatchObject({ collect: true });
    expect(w.observe(poll({ imports: { succeeded: 1 }, messages: 40 }), 1000 + WAVE_HOLD_MS)).toMatchObject({ collect: false, index: false });
  });

  it("a finished card between two polls makes AI working for the hold", () => {
    const w = new StageWatch();
    w.observe(poll({ cards: { succeeded: 4 } }), 0);
    expect(w.observe(poll({ cards: { succeeded: 5 } }), 1000).ai).toBe(true);
    expect(w.observe(poll({ cards: { succeeded: 5 } }), 1000 + WAVE_HOLD_MS - 1).ai).toBe(true);
    expect(w.observe(poll({ cards: { succeeded: 5 } }), 1000 + WAVE_HOLD_MS).ai).toBe(false);
  });

  it("a replaced import job lowers succeeded and raises it again: both changes count as work", () => {
    const w = new StageWatch();
    w.observe(poll({ imports: { succeeded: 3 } }), 0);
    expect(w.observe(poll({ imports: { succeeded: 2 } }), 1000).collect).toBe(true);
    expect(w.observe(poll({ imports: { succeeded: 3 } }), 9000).collect).toBe(true);
  });

  it("first load alone is not work: finished jobs already there do not light a stage", () => {
    const work = new StageWatch().observe(poll({ imports: { succeeded: 10 }, cards: { succeeded: 99 }, messages: 500 }), 0);
    expect(work).toMatchObject({ collect: false, index: false, ai: false });
  });

  it("pause stops every stage at once, even inside the hold", () => {
    const w = new StageWatch();
    expect(w.observe(poll({ imports: { running: 3 }, cards: { running: 2 } }), 0)).toMatchObject({ collect: true, ai: true });
    expect(w.observe(poll({ paused: true, imports: { running: 3 }, cards: { running: 2 } }), 100)).toMatchObject({ collect: false, index: false, ai: false });
    expect(w.observe(poll({}), 200).collect).toBe(false);
  });

  it("the hold asks for one wake-up at its end and none while the stage runs or is idle", () => {
    const w = new StageWatch();
    expect(w.observe(poll({ imports: { running: 1 } }), 0).holdEnds).toBeNull();
    expect(w.observe(poll({}), 500).holdEnds).toBe(WAVE_HOLD_MS);
    expect(w.observe(poll({}), WAVE_HOLD_MS + 500).holdEnds).toBeNull();
  });
});
