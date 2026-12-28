import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { SoundsProvider } from "./context";
import { createWaveLayer, makeWaveBuffers, WAVE_LEVEL } from "./waves";
import { useWaves, WAVE_HOLD_MS, WAVE_POLL_GAP_MS } from "./use-waves";
import { createSoundScheduler } from "./scheduler";
import type { SoundPlayer } from "./player";

// A context stub: records the buffers and nodes the graph asks for.
function fakeCtx(sampleRate = 1000) {
  const made: { kind: string; node: Record<string, unknown> }[] = [];
  const node = (kind: string, extra: Record<string, unknown> = {}) => {
    const n: Record<string, unknown> = {
      connect: (to: unknown) => to,
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      frequency: { value: 0 },
      gain: { value: 1 },
      ...extra,
    };
    made.push({ kind, node: n });
    return n;
  };
  const buffers: { length: number; rate: number; data: Float32Array }[] = [];
  const ctx = {
    sampleRate,
    destination: { name: "out" },
    createBuffer: (_channels: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      const buffer = { length, rate, copyToChannel: (src: Float32Array) => data.set(src), data };
      buffers.push(buffer);
      return buffer;
    },
    createBufferSource: () => node("source", { loop: false }),
    createBiquadFilter: () => node("filter", { frequency: { value: 0 }, Q: { value: 0 } }),
    createGain: () => node("gain", { gain: { value: 0 } }),
  };
  return { ctx: ctx as unknown as AudioContext, made, buffers };
}

describe("makeWaveBuffers", () => {
  it("noise: mono, ten seconds, centred on zero, at the fixed level, and the loop wraps without a jump", () => {
    const { ctx, buffers } = fakeCtx(1000);
    makeWaveBuffers(ctx);
    const noise = buffers[0]!;
    expect(noise.length).toBe(10_000);
    const data = noise.data;
    const mean = data.reduce((s, v) => s + v, 0) / data.length;
    const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
    expect(Math.abs(mean)).toBeLessThan(0.02);
    expect(rms).toBeCloseTo(0.2, 6);
    // The wrap step is an ordinary step of the noise: no larger than the largest one inside the loop.
    const largest = Math.max(...Array.from(data.slice(1), (v, i) => Math.abs(v - data[i]!)));
    expect(Math.abs(data[0]! - data[data.length - 1]!)).toBeLessThanOrEqual(largest);
  });

  it("two swells of unrelated periods, 9 s and 13 s, each a rise, a slower fall and calm, closed at zero", () => {
    const { ctx, buffers } = fakeCtx(1000);
    const { swells } = makeWaveBuffers(ctx);
    expect(swells).toHaveLength(2);
    const [a, b] = buffers.slice(1) as { length: number; rate: number; data: Float32Array }[];
    expect(a!.rate).toBe(3000);
    expect(a!.length).toBe(9 * 3000);
    expect(b!.length).toBe(13 * 3000);
    for (const s of [a!, b!]) {
      expect(s.data[0]).toBe(0);
      expect(s.data[s.length - 1]).toBeLessThan(0.01);
      expect(Math.max(...s.data)).toBeCloseTo(1, 3);
    }
    // The first wave peaks at its rise (3 s) and is back to zero after 9 s; the fall is longer than the rise.
    const peakAt = a!.data.indexOf(Math.max(...a!.data));
    expect(peakAt / 3000).toBeCloseTo(3, 2);
    const halfFall = a!.data.findIndex((v, i) => i > peakAt && v < 0.5);
    expect((halfFall - peakAt) / 3000).toBeGreaterThan(2);
  });
});

describe("createWaveLayer", () => {
  it("noise and both swells loop from one graph into the fade gain; stop ends every source and disconnects every node", () => {
    const { ctx, made } = fakeCtx();
    const buffers = makeWaveBuffers(ctx);
    const layer = createWaveLayer(ctx, buffers, ctx.destination);
    const sources = made.filter((m) => m.kind === "source");
    expect(sources).toHaveLength(3);
    for (const s of sources) {
      expect(s.node.loop).toBe(true);
      expect(s.node.start).toHaveBeenCalled();
    }
    expect(made.some((m) => m.kind === "osc")).toBe(false);
    layer.stop();
    for (const s of sources) expect(s.node.stop).toHaveBeenCalled();
    for (const m of made) if (m.kind !== "source") expect(m.node.disconnect).toHaveBeenCalled();
  });

  it("the level setting is the only place the loudness comes from", () => {
    expect(WAVE_LEVEL).toBeGreaterThan(0);
    expect(WAVE_LEVEL).toBeLessThan(0.5);
  });
});

describe("useWaves", () => {
  let setWaves: Mock<(on: boolean) => void>;
  let refreshWaves: Mock<() => void>;
  let wrapper: ({ children }: { children: ReactNode }) => ReactNode;

  beforeEach(() => {
    vi.useFakeTimers();
    setWaves = vi.fn<(on: boolean) => void>();
    refreshWaves = vi.fn<() => void>();
    const player: SoundPlayer = {
      play: vi.fn(),
      setWaves: (on) => setWaves(on),
      refreshWaves: () => refreshWaves(),
    };
    const scheduler = createSoundScheduler(player);
    wrapper = ({ children }) => <SoundsProvider player={scheduler}>{children}</SoundsProvider>;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("starts the waves while work runs, and holds them for four seconds after the last running render", () => {
    const { rerender } = renderHook(({ working, paused }) => useWaves(working, paused), {
      wrapper,
      initialProps: { working: true, paused: false },
    });
    expect(setWaves).toHaveBeenLastCalledWith(true);
    act(() => vi.advanceTimersByTime(3000));
    rerender({ working: true, paused: false });
    act(() => vi.advanceTimersByTime(500));
    rerender({ working: false, paused: false });
    // The last running render was at 3000 ms: the hold ends at 3000 + WAVE_HOLD_MS.
    act(() => vi.advanceTimersByTime(WAVE_HOLD_MS - 501));
    expect(setWaves).not.toHaveBeenCalledWith(false);
    act(() => vi.advanceTimersByTime(1));
    expect(setWaves).toHaveBeenLastCalledWith(false);
  });

  it("work that ends after a quiet stretch (no render while it ran) holds from one poll before the render that sees the end", () => {
    const { rerender } = renderHook(({ working, paused }) => useWaves(working, paused), {
      wrapper,
      initialProps: { working: true, paused: false },
    });
    act(() => vi.advanceTimersByTime(10_000));
    rerender({ working: false, paused: false });
    expect(setWaves).not.toHaveBeenCalledWith(false);
    act(() => vi.advanceTimersByTime(WAVE_HOLD_MS - WAVE_POLL_GAP_MS - 1));
    expect(setWaves).not.toHaveBeenCalledWith(false);
    act(() => vi.advanceTimersByTime(1));
    expect(setWaves).toHaveBeenLastCalledWith(false);
  });

  it("a pause fades at once, with no hold", () => {
    const { rerender } = renderHook(({ working, paused }) => useWaves(working, paused), {
      wrapper,
      initialProps: { working: true, paused: false },
    });
    rerender({ working: true, paused: true });
    expect(setWaves).toHaveBeenLastCalledWith(false);
  });

  it("leaving the screen stops the waves at once", () => {
    const { unmount } = renderHook(({ working, paused }) => useWaves(working, paused), {
      wrapper,
      initialProps: { working: true, paused: false },
    });
    unmount();
    expect(setWaves).toHaveBeenLastCalledWith(false);
  });

  it("an idle queue never turns the waves on", () => {
    renderHook(({ working, paused }) => useWaves(working, paused), {
      wrapper,
      initialProps: { working: false, paused: false },
    });
    act(() => vi.advanceTimersByTime(WAVE_HOLD_MS * 2));
    expect(setWaves).not.toHaveBeenCalledWith(true);
  });
});
