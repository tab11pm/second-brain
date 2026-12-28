import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSoundScheduler, DEDUPE_MS, TAP_DELAY_MS } from "./scheduler";
import type { VoiceName } from "./voices";

let voices: VoiceName[];
beforeEach(() => {
  vi.useFakeTimers();
  voices = [];
});
afterEach(() => {
  vi.useRealTimers();
});

const sched = () => createSoundScheduler({ play: (v) => voices.push(v) });
const wait = (ms: number) => vi.advanceTimersByTime(ms);

describe("createSoundScheduler", () => {
  it("the tap window is 30 ms", () => {
    expect(TAP_DELAY_MS).toBe(30);
    expect(DEDUPE_MS).toBe(60);
  });

  it("a tap plays after the window, not before", () => {
    const s = sched();
    s.tap();
    wait(TAP_DELAY_MS - 1);
    expect(voices).toEqual([]);
    wait(1);
    expect(voices).toEqual(["tap"]);
  });

  it("a result that arrives while the tap is pending replaces it: done only", () => {
    const s = sched();
    s.tap();
    wait(5);
    s.play("done");
    wait(100);
    expect(voices).toEqual(["done"]);
  });

  it("a failing check gives error only, not error then tap", () => {
    const s = sched();
    s.tap();
    s.play("error");
    wait(100);
    expect(voices).toEqual(["error"]);
  });

  it("a tap that comes after a result in the window is dropped", () => {
    const s = sched();
    s.play("done");
    s.tap();
    wait(100);
    expect(voices).toEqual(["done"]);
  });

  it("close and done in one window: the result wins", () => {
    const s = sched();
    s.play("close");
    s.play("done");
    wait(100);
    expect(voices).toEqual(["done"]);
  });

  it("done first, then close in one window: done stays", () => {
    const s = sched();
    s.play("done");
    s.play("close");
    wait(100);
    expect(voices).toEqual(["done"]);
  });

  it("a result that arrives later than the window is a second voice", () => {
    const s = sched();
    s.tap();
    wait(100);
    s.play("done");
    wait(100);
    expect(voices).toEqual(["tap", "done"]);
  });

  it("the same voice twice inside the de-duplication window plays once", () => {
    const s = sched();
    s.play("found");
    wait(TAP_DELAY_MS);
    s.play("found");
    wait(TAP_DELAY_MS);
    expect(voices).toEqual(["found"]);
  });

  it("a chosen option keeps its tap even right after its list was picked", () => {
    const s = sched();
    s.play("open");
    s.pick();
    s.tap(true);
    wait(100);
    expect(voices).toEqual(["open", "tap"]);
  });

  it("a close right after a pick is silent: the choice is the sound, even when the commit comes late", () => {
    const s = sched();
    s.pick();
    wait(200);
    s.play("close");
    wait(100);
    expect(voices).toEqual([]);
  });

  it("a background stage never replaces the open voice of a dialog the user just opened", () => {
    const s = sched();
    s.play("open");
    s.background("stage");
    wait(100);
    expect(voices).toEqual(["stage", "open"]);
  });

  it("cancel drops the pending voice", () => {
    const s = sched();
    s.tap();
    s.cancel();
    wait(100);
    expect(voices).toEqual([]);
  });
});

describe("waves pass through the scheduler", () => {
  it("setWaves and refreshWaves reach the player", () => {
    const sink = { play: vi.fn(), setWaves: vi.fn(), refreshWaves: vi.fn() };
    const scheduler = createSoundScheduler(sink);
    scheduler.setWaves(true);
    scheduler.refreshWaves();
    expect(sink.setWaves).toHaveBeenCalledWith(true);
    expect(sink.refreshWaves).toHaveBeenCalledTimes(1);
  });

  it("a player without waves is silent", () => {
    const scheduler = createSoundScheduler({ play: vi.fn() });
    expect(() => {
      scheduler.setWaves(true);
      scheduler.refreshWaves();
    }).not.toThrow();
  });
});
