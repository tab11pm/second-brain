import { deleteDB, openDB, type IDBPDatabase, type IDBPTransaction } from "idb";
import {
  STORE_NAMES,
  type ReadTx,
  type Repository,
  type StoreName,
  type Stores,
  type WriteTx,
} from "@second-brain/core";

type Tx<M extends IDBTransactionMode> = IDBPTransaction<unknown, string[], M>;

// `all` answers a single-field lookup from an index when the field is listed here; other fields are filtered after a scan.
const INDEXES: Partial<Record<StoreName, string[]>> = {
  sessions: ["sourceId", "projectId"],
  messages: ["sessionId"],
  chunks: ["sessionId"],
  cards: ["sessionId", "projectId", "chunkId"],
  atoms: ["cardId"],
  jobs: ["state", "deduplicationKey"],
};

function createSchema(db: IDBPDatabase<unknown>): void {
  for (const name of STORE_NAMES) {
    const store = db.createObjectStore(name, { keyPath: "id" });
    for (const field of INDEXES[name] ?? []) store.createIndex(field, field);
  }
}

// Only IDB requests are awaited inside these, so the transaction stays active for the whole callback.
function reads(tx: Tx<IDBTransactionMode>): ReadTx {
  const all = async <S extends StoreName>(store: S, where: Partial<Stores[S]> = {}) => {
    const os = tx.objectStore(store);
    const entries = Object.entries(where);
    const [only] = entries;
    const useIndex =
      entries.length === 1 && only !== undefined && typeof only[1] === "string" && os.indexNames.contains(only[0]);
    const rows: Stores[S][] = useIndex ? await os.index(only[0]).getAll(only[1]) : await os.getAll();
    return rows.filter((row) => entries.every(([k, v]) => row[k as keyof Stores[S]] === v));
  };
  return {
    async get<S extends StoreName>(store: S, id: string) {
      return (await tx.objectStore(store).get(id)) as Stores[S] | undefined;
    },
    all,
    // shortcut: counts by reading the matching rows; the demo store is small enough.
    async count<S extends StoreName>(store: S, where: Partial<Stores[S]> = {}) {
      return (await all(store, where)).length;
    },
  };
}

function writes(tx: Tx<"readwrite">): WriteTx {
  return {
    ...reads(tx),
    async put<S extends StoreName>(store: S, row: Stores[S]) {
      await tx.objectStore(store).put(row);
    },
    async delete<S extends StoreName>(store: S, id: string) {
      await tx.objectStore(store).delete(id);
    },
  };
}

export async function createIdbRepository(dbName = "second-brain-demo"): Promise<Repository> {
  const db = await openDB(dbName, 1, { upgrade: createSchema });

  // A throw aborts the transaction, so a failed callback leaves stored data unchanged.
  // The abort rejects `done`; that rejection is already reported by rethrowing `err`.
  async function run<M extends IDBTransactionMode, T>(mode: M, body: (tx: Tx<M>) => Promise<T>): Promise<T> {
    const tx = db.transaction([...STORE_NAMES], mode);
    let result: T;
    try {
      result = await body(tx);
      await tx.done;
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // Already finished (auto-aborted by a failed request, or committed).
      }
      await tx.done.catch(() => undefined);
      throw err;
    }
    return result;
  }

  return {
    read: (fn) => run("readonly", (tx) => fn(reads(tx))),
    write: (fn) => run("readwrite", (tx) => fn(writes(tx))),
    dump() {
      return run("readonly", async (tx) => {
        const out = {} as { [S in StoreName]: Stores[S][] };
        for (const s of STORE_NAMES) out[s] = await tx.objectStore(s).getAll();
        return out;
      });
    },
    replaceAll(data) {
      return run("readwrite", async (tx) => {
        for (const s of STORE_NAMES) {
          const store = tx.objectStore(s);
          await store.clear();
          for (const row of data[s] ?? []) await store.put(row);
        }
      });
    },
  };
}

// shortcut: Repository has no close(), so an open connection to this database blocks the delete until the page unloads; add close() when a caller needs an in-session reset.
export async function deleteIdbDatabase(dbName: string): Promise<void> {
  await deleteDB(dbName);
}
