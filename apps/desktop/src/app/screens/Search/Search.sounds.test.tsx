import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchHit, SearchPage } from "@second-brain/plugin-sdk";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Search } from "./Search";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const hit = (id: string): SearchHit => ({
  id,
  kind: "card",
  title: "Решили перейти на FTS5",
  snippet: "Выбрали FTS5 для поиска",
  highlights: [[8, 12]],
  sourceId: "s1",
  projectId: "p1",
  eventAt: "2026-11-10T10:00:00.000Z",
  aiGenerated: true,
  superseded: false,
});

const page = (items: SearchHit[]): SearchPage => ({ items, total: items.length, cursor: null, hasMore: false });

function render(search: () => Promise<SearchPage>, route: string, voices: string[]) {
  return renderWithApp(<Search />, {
    core: createFakeCore({ search, listProjects: async () => [] }),
    route,
    sounds: { play: (v) => voices.push(v) },
  });
}

describe("search sounds", () => {
  it("a submitted query with hits sounds found once its results arrive", async () => {
    const voices: string[] = [];
    render(async () => page([hit("a")]), "/search?q=FTS5", voices);
    await screen.findByText("Решили перейти на FTS5");
    await waitFor(() => expect(voices).toEqual(["found"]));
  });

  it("a submitted query without hits sounds empty", async () => {
    const voices: string[] = [];
    render(async () => page([]), "/search?q=zzz", voices);
    await waitFor(() => expect(voices).toEqual(["empty"]));
  });

  it("the empty hint (no query) is silent", async () => {
    const voices: string[] = [];
    render(async () => page([]), "/search", voices);
    await screen.findByText("Введите запрос…");
    expect(voices).toEqual([]);
  });

  it("a refetch of the same query after a core event is silent", async () => {
    const voices: string[] = [];
    let calls = 0;
    let emit: ((e: { type: string }) => void) | undefined;
    renderWithApp(<Search />, {
      core: createFakeCore({
        search: async () => {
          calls += 1;
          return page([hit("a")]);
        },
        listProjects: async () => [],
        subscribe: (listener) => {
          emit = listener as (e: { type: string }) => void;
          return () => {};
        },
      }),
      route: "/search?q=FTS5",
      sounds: { play: (v) => voices.push(v) },
    });
    await screen.findByText("Решили перейти на FTS5");
    await waitFor(() => expect(voices).toEqual(["found"]));
    // A card update invalidates the search key: the same query is fetched again.
    await act(async () => emit?.({ type: "card.updated" }));
    await waitFor(() => expect(calls).toBe(2));
    // The scheduler's tap window passes before the silence is checked.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(voices).toEqual(["found"]);
  });
});
