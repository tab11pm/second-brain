import { openDB, type DBSchema } from "idb";
import { SbError, type FsEntry, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { seedWorldFiles } from "./seed/world-files";

// The demo's virtual disk: the sources the connectors read. Directories are implied by file paths.
export interface World extends ReadonlyFs {
  write(path: string, content: string): Promise<void>;
  append(path: string, content: string): Promise<void>;
  remove(path: string): Promise<void>;
  reset(): Promise<void>;
}

interface FileRow {
  path: string;
  content: string;
  mtime: string;
}

interface WorldSchema extends DBSchema {
  files: { key: string; value: FileRow };
}

const now = () => new Date().toISOString();
// "/" stays "/", "/a/b/" becomes "/a/b/": children of a directory always start with this prefix.
const childPrefix = (dir: string) => `${dir.replace(/\/+$/, "")}/`;
const latest = (rows: FileRow[]) => rows.reduce((max, r) => (r.mtime > max ? r.mtime : max), "");

export async function createWorld(dbName = "second-brain-demo-world"): Promise<World> {
  const db = await openDB<WorldSchema>(dbName, 1, {
    upgrade(d) {
      d.createObjectStore("files", { keyPath: "path" });
    },
  });

  async function replaceAll(files: Record<string, string>): Promise<void> {
    const tx = db.transaction("files", "readwrite");
    await tx.store.clear();
    const mtime = now();
    for (const [path, content] of Object.entries(files)) await tx.store.put({ path, content, mtime });
    await tx.done;
  }

  // shortcut: list and stat read the whole store, fine for the ~12-file seed, add a key-range read when the seed grows.
  async function under(dir: string): Promise<FileRow[]> {
    const prefix = childPrefix(dir);
    return (await db.getAll("files")).filter((row) => row.path.startsWith(prefix));
  }

  if ((await db.count("files")) === 0) await replaceAll(seedWorldFiles());

  return {
    async list(dir) {
      const prefix = childPrefix(dir);
      const entries = new Map<string, FsEntry>();
      for (const row of await under(dir)) {
        const slash = row.path.slice(prefix.length).indexOf("/");
        const path = slash === -1 ? row.path : row.path.slice(0, prefix.length + slash);
        const prev = entries.get(path);
        // A directory's mtime is the newest file below it.
        const mtime = prev && prev.mtime > row.mtime ? prev.mtime : row.mtime;
        entries.set(path, {
          path,
          kind: slash === -1 ? "file" : "dir",
          size: slash === -1 ? row.content.length : 0,
          mtime,
        });
      }
      return [...entries.values()];
    },

    async stat(path) {
      const row = await db.get("files", path);
      if (row) return { path, kind: "file", size: row.content.length, mtime: row.mtime };
      const rows = await under(path);
      if (rows.length === 0) return null;
      return { path, kind: "dir", size: 0, mtime: latest(rows) };
    },

    async readText(path, range) {
      const row = await db.get("files", path);
      if (!row) throw new SbError({ code: "not_found", message: "not_found: file does not exist", retryable: false });
      return row.content.slice(range?.start, range?.end);
    },

    async write(path, content) {
      await db.put("files", { path, content, mtime: now() });
    },

    async append(path, content) {
      const tx = db.transaction("files", "readwrite");
      const row = await tx.store.get(path);
      await tx.store.put({ path, content: (row?.content ?? "") + content, mtime: now() });
      await tx.done;
    },

    async remove(path) {
      await db.delete("files", path);
    },

    reset: () => replaceAll(seedWorldFiles()),
  };
}
