import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AtomDto, CoreClient, RecentCardDto, RecentPage, RecentQuery } from "@second-brain/plugin-sdk";
import type { Phase } from "./useCoreData";
import { useCoreRefresh } from "./useCoreRefresh";

export const PAGE_SIZE = 20;

export type Filter = "all" | "decisions" | "problems";

// «Решения» = decision + constraint, «Проблемы» = problem + solution.
export const FILTER_TYPES: Record<Filter, AtomDto["type"][] | undefined> = {
  all: undefined,
  decisions: ["decision", "constraint"],
  problems: ["problem", "solution"],
};

export interface FeedState {
  phase: Phase;
  pages: RecentPage[];
  loadingMore: boolean;
  moreFailed: boolean;
}

// Fetches up to `count` pages by following the cursor; stops early at the last page.
async function fetchPages(core: CoreClient, base: RecentQuery, count: number): Promise<RecentPage[]> {
  const pages: RecentPage[] = [];
  let cursor: string | undefined;
  while (pages.length < count) {
    const page = await core.listRecentCards({ ...base, cursor });
    pages.push(page);
    if (!page.hasMore || page.cursor === null) break;
    cursor = page.cursor;
  }
  return pages;
}

// The feed for one period and filter: a first page, "show more" pages, and a refresh that keeps the loaded pages.
export function useFeed(core: CoreClient, since: string | undefined, filter: Filter) {
  const [state, setState] = useState<FeedState>({ phase: "loading", pages: [], loadingMore: false, moreFailed: false });
  const [attempt, setAttempt] = useState(0);
  // Every load and "show more" belongs to a generation. A changed filter or period, a retry or an unmount starts
  // a new one, so an answer from the old query is dropped.
  const gen = useRef(0);
  const pagesRef = useRef<RecentPage[]>([]);
  // Refreshes run one at a time: a refresh asked for meanwhile is kept as one trailing refresh.
  const refreshing = useRef(false);
  const refreshQueued = useRef(false);
  // Layout effect: the ref is set in the same commit as the pages, so a refresh never counts a stale list.
  useLayoutEffect(() => {
    pagesRef.current = state.pages;
  }, [state.pages]);

  const base = useCallback(
    (): RecentQuery => ({ since, types: FILTER_TYPES[filter], limit: PAGE_SIZE }),
    [since, filter],
  );

  useEffect(() => {
    const g = ++gen.current;
    setState({ phase: "loading", pages: [], loadingMore: false, moreFailed: false });
    fetchPages(core, base(), 1).then(
      (pages) => {
        if (g === gen.current) setState({ phase: "ready", pages, loadingMore: false, moreFailed: false });
      },
      () => {
        if (g === gen.current) setState((s) => ({ ...s, phase: "error" }));
      },
    );
    return () => {
      gen.current++;
    };
  }, [core, base, attempt]);

  // Refresh re-reads the pages already on screen, so the list does not jump back to the first page.
  const refreshNow = useRef<() => void>(() => {});
  const doRefresh = () => {
    if (refreshing.current) {
      refreshQueued.current = true;
      return;
    }
    refreshing.current = true;
    refreshQueued.current = false;
    const g = gen.current;
    const before = pagesRef.current.length;
    fetchPages(core, base(), Math.max(1, before)).then(
      (pages) => {
        refreshing.current = false;
        if (g === gen.current) {
          // A "show more" that finished meanwhile changed the list: read it again instead of dropping pages.
          if (pagesRef.current.length === before) setState((s) => ({ ...s, phase: "ready", pages }));
          else refreshQueued.current = true;
        }
        if (refreshQueued.current) refreshNow.current();
      },
      () => {
        // Keep what is on screen; the next event tries again.
        refreshing.current = false;
        if (refreshQueued.current) refreshNow.current();
      },
    );
  };
  // Layout effect: an event in the gap after a commit must call the refresh of the current filter and period.
  useLayoutEffect(() => {
    refreshNow.current = doRefresh;
  });
  useCoreRefresh(core, () => refreshNow.current());

  const loadMore = () => {
    const last = state.pages.at(-1);
    if (last === undefined || !last.hasMore || last.cursor === null || state.loadingMore) return;
    const g = gen.current;
    setState((s) => ({ ...s, loadingMore: true, moreFailed: false }));
    core.listRecentCards({ ...base(), cursor: last.cursor }).then(
      (page) => {
        if (g === gen.current) setState((s) => ({ ...s, pages: [...s.pages, page], loadingMore: false }));
      },
      () => {
        if (g === gen.current) setState((s) => ({ ...s, loadingMore: false, moreFailed: true }));
      },
    );
  };

  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: RecentCardDto[] = [];
    for (const page of state.pages) {
      for (const card of page.items) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        out.push(card);
      }
    }
    return out;
  }, [state.pages]);

  const last = state.pages.at(-1);
  return {
    phase: state.phase,
    items,
    counts: state.pages[0]?.counts,
    total: state.pages[0]?.total ?? 0,
    hasMore: last?.hasMore === true,
    loadingMore: state.loadingMore,
    moreFailed: state.moreFailed,
    loadMore,
    retry: () => setAttempt((a) => a + 1),
  };
}
