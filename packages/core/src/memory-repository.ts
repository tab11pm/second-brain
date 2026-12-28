import type { ReadTx, Repository, WriteTx } from "./repository";
import { STORE_NAMES, type StoreName, type Stores } from "./rows";

type Tables = { [S in StoreName]: Map<string, Stores[S]> };
type Dump = { [S in StoreName]: Stores[S][] };

function emptyTables(): Tables {
  return Object.fromEntries(STORE_NAMES.map((s) => [s, new Map()])) as Tables;
}

function fill<S extends StoreName>(tables: Tables, s: S, rows: Stores[S][] | undefined): void {
  for (const row of rows ?? []) tables[s].set(row.id, structuredClone(row));
}

function toTables(data: Partial<Dump>): Tables {
  const tables = emptyTables();
  for (const s of STORE_NAMES) fill(tables, s, data[s]);
  return tables;
}

function readTx(tables: Tables): ReadTx {
  const matching = <S extends StoreName>(s: S, where: Partial<Stores[S]>) =>
    [...tables[s].values()].filter((row) => Object.entries(where).every(([k, v]) => row[k as keyof typeof row] === v));
  return {
    async get(s, id) {
      return structuredClone(tables[s].get(id));
    },
    async all(s, where = {}) {
      return structuredClone(matching(s, where));
    },
    async count(s, where = {}) {
      return matching(s, where).length;
    },
  };
}

function writeTx(draft: Tables): WriteTx {
  return {
    ...readTx(draft),
    async put(s, row) {
      draft[s].set(row.id, structuredClone(row));
    },
    async delete(s, id) {
      draft[s].delete(id);
    },
  };
}

export function createMemoryRepository(): Repository {
  let committed = emptyTables();
  let tail: Promise<unknown> = Promise.resolve();

  // Writes and replaceAll run one at a time, so a write never starts from a stale snapshot.
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };

  return {
    // Writes never mutate `committed` in place (they work on a clone), so a read's snapshot stays stable.
    async read(fn) {
      return fn(readTx(committed));
    },
    write(fn) {
      return serial(async () => {
        const draft = structuredClone(committed);
        const result = await fn(writeTx(draft));
        committed = draft;
        return result;
      });
    },
    async dump() {
      return Object.fromEntries(
        STORE_NAMES.map((s) => [s, structuredClone([...committed[s].values()])]),
      ) as Dump;
    },
    replaceAll(data) {
      return serial(async () => {
        committed = toTables(data);
      });
    },
  };
}
