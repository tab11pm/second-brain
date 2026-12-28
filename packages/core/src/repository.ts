import type { Stores, StoreName } from "./rows";
import type { RecentPage, RecentQuery, ReplacementDto, SearchPage, SearchQuery } from "@second-brain/plugin-sdk";
import type { SearchDocument } from "./search/search";

export interface ReadTx {
  get<S extends StoreName>(store: S, id: string): Promise<Stores[S] | undefined>;
  /** Equality on every provided field (`===`). Arrays and objects are not supported in `where`. */
  all<S extends StoreName>(store: S, where?: Partial<Stores[S]>): Promise<Stores[S][]>;
  /** Same filter as `all`, counted without returning the rows. */
  count<S extends StoreName>(store: S, where?: Partial<Stores[S]>): Promise<number>;
}

export interface WriteTx extends ReadTx {
  put<S extends StoreName>(store: S, row: Stores[S]): Promise<void>;
  delete<S extends StoreName>(store: S, id: string): Promise<void>;
}

export interface Repository {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  /**
   * The callback must use only tx operations: IndexedDB commits the transaction
   * as soon as no request is pending, so awaiting anything else (fetch, timers,
   * other promises) inside it can break the commit. A rejected callback leaves
   * all stored data unchanged.
   */
  write<T>(fn: (tx: WriteTx) => Promise<T>): Promise<T>;
  /** Returns every store, including empty ones. */
  dump(): Promise<{ [S in StoreName]: Stores[S][] }>;
  /** Replaces every store; a store missing from `data` becomes empty. */
  replaceAll(data: { [S in StoreName]: Stores[S][] }): Promise<void>;
  search?(query: SearchQuery, now: Date): Promise<SearchPage>;
  listRecentCards?(query: RecentQuery): Promise<RecentPage>;
  listReplacements?(): Promise<ReplacementDto[]>;
  rebuildSearchIndex?(builder: (tx: ReadTx) => Promise<SearchDocument[]>): Promise<void>;
  snapshotTo?(path: string): Promise<{ sizeBytes: number; createdAt: string }>;
  swapFrom?(path: string, fixup: (tx: WriteTx) => Promise<void>, afterValidated?: () => Promise<void>): Promise<{ safetyPath: string }>;
}
