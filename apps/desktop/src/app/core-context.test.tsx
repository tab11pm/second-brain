import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import type { CoreEvent } from "@second-brain/plugin-sdk";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeCore } from "./testing/fake-core";
import { CoreProvider, type AppBoot } from "./core-context";

function mount() {
  let listener: (e: CoreEvent) => void = () => {};
  const unsubscribe = vi.fn();
  const core = createFakeCore({
    subscribe: (l) => {
      listener = l;
      return unsubscribe;
    },
  });
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const boot: AppBoot = { core, simulator: null, uiPlugins: [], mcp: null, shell: null };
  const view = render(
    <QueryClientProvider client={client}>
      <CoreProvider boot={boot}>
        <p>content</p>
      </CoreProvider>
    </QueryClientProvider>,
  );
  const emit = (e: CoreEvent) => listener(e);
  return { ...view, emit, invalidate, unsubscribe };
}

// Refreshes per query key, as JSON strings, in call order.
function refreshes(invalidate: ReturnType<typeof vi.spyOn>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [filter] of invalidate.mock.calls as [{ queryKey: readonly unknown[] }][]) {
    const key = JSON.stringify(filter.queryKey);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

const jobChanged = (i: number): CoreEvent => ({ type: "job.changed", jobId: `j${i}` });

describe("core events refresh queries at most once per window and key", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  test("10 000 job events refresh each key at most twice in the first second, and the last event is not lost", () => {
    const { emit, invalidate } = mount();

    act(() => {
      for (let i = 0; i < 10_000; i += 1) emit(jobChanged(i));
    });
    // The first event refreshes at once; the rest of the window is one refresh at its end.
    expect(refreshes(invalidate)).toEqual({ '["status"]': 1, '["jobs"]': 1 });
    act(() => vi.advanceTimersByTime(999));
    expect(refreshes(invalidate)).toEqual({ '["status"]': 1, '["jobs"]': 1 });
    act(() => vi.advanceTimersByTime(1));
    expect(refreshes(invalidate)).toEqual({ '["status"]': 2, '["jobs"]': 2 });
    act(() => vi.advanceTimersByTime(10_000));
    expect(refreshes(invalidate)).toEqual({ '["status"]': 2, '["jobs"]': 2 });
  });

  test("a single event inside a window is refreshed at the end of that window", () => {
    const { emit, invalidate } = mount();

    act(() => emit(jobChanged(1)));
    act(() => vi.advanceTimersByTime(300));
    act(() => emit(jobChanged(2)));
    act(() => vi.advanceTimersByTime(699));
    expect(refreshes(invalidate)).toEqual({ '["status"]': 1, '["jobs"]': 1 });
    act(() => vi.advanceTimersByTime(1));
    expect(refreshes(invalidate)).toEqual({ '["status"]': 2, '["jobs"]': 2 });
  });

  test("events of different keys do not share a window", () => {
    const { emit, invalidate } = mount();

    act(() => {
      emit(jobChanged(1));
      emit({ type: "card.updated", cardId: "c1" });
    });

    expect(refreshes(invalidate)).toEqual({
      '["status"]': 1,
      '["jobs"]': 1,
      '["search"]': 1,
      '["record"]': 1,
      '["excerpt"]': 1,
    });
  });

  test("unmount clears the pending refresh and unsubscribes", () => {
    const { emit, invalidate, unsubscribe, unmount } = mount();

    act(() => {
      for (let i = 0; i < 5; i += 1) emit(jobChanged(i));
    });
    unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(5_000));

    expect(refreshes(invalidate)).toEqual({ '["status"]': 1, '["jobs"]': 1 });
  });
});
