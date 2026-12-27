import { describe, expect, it } from "vitest";
import type { PluginModule } from "../capabilities";
import { checkCompatibility } from "../compat";
import type { FsEntry, PluginContext, ReadonlyFs } from "../context";
import { parseManifest } from "../manifest";

// discover may read past the first newline by at most one window of this size.
export const HEAD_WINDOW = 1024;
const MTIME = "2026-11-11T00:00:00.000Z";

function cursorOffset(cursor: string | null): number {
  if (cursor === null) return 0;
  if (/^\d+$/.test(cursor)) return Number(cursor);
  if (cursor.startsWith("v1:")) return JSON.parse(decodeURIComponent(cursor.slice(3))).offset as number;
  throw new Error("connector cursor must be opaque to the SDK test harness");
}

export interface ConnectorFixture {
  root: string;
  files: Record<string, string>;
}

export interface ReadRecord {
  path: string;
  start?: number;
  end?: number;
}

export interface MemoryFs extends ReadonlyFs {
  readonly reads: ReadRecord[];
  write(path: string, content: string): void;
}

// Directories are implied by file paths; size is the content length, as offsets are UTF-16 units.
export function createMemoryContext(
  pluginId: string,
  files: Record<string, string>,
): { ctx: PluginContext; fs: MemoryFs } {
  const content = new Map(Object.entries(files));
  const reads: ReadRecord[] = [];
  const under = (dir: string) => `${dir.replace(/\/$/, "")}/`;
  const fs: MemoryFs = {
    reads,
    write: (path, text) => {
      content.set(path, text);
    },
    list: async (dir) => {
      const prefix = under(dir);
      const children = new Map<string, FsEntry>();
      for (const [path, text] of content) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) {
          children.set(path, { path, kind: "file", size: text.length, mtime: MTIME });
        } else {
          const child = prefix + rest.slice(0, slash);
          children.set(child, { path: child, kind: "dir", size: 0, mtime: MTIME });
        }
      }
      return [...children.values()];
    },
    stat: async (path) => {
      const text = content.get(path);
      if (text !== undefined) return { path, kind: "file", size: text.length, mtime: MTIME };
      const isDir = [...content.keys()].some((p) => p.startsWith(under(path)));
      return isDir ? { path, kind: "dir", size: 0, mtime: MTIME } : null;
    },
    readText: async (path, range) => {
      reads.push({ path, start: range?.start, end: range?.end });
      const text = content.get(path);
      if (text === undefined) throw new Error(`ENOENT: ${path}`);
      return text.slice(range?.start ?? 0, range?.end);
    },
  };
  const store = new Map<string, unknown>();
  const ctx: PluginContext = {
    pluginId,
    fs,
    fetch: (() => Promise.reject(new Error("connectors have no network access in tests"))) as typeof fetch,
    now: () => new Date(MTIME),
    logger: { info() {}, warn() {}, error() {} },
    storage: {
      get: async (key) => store.get(key),
      set: async (key, value) => {
        store.set(key, value);
      },
    },
  };
  return { ctx, fs };
}

const endOfComplete = (text: string) => text.lastIndexOf("\n") + 1;

// Each case runs against a fresh in-memory fs built from fixture.files.
export function runConnectorContract(plugin: PluginModule, fixture: ConnectorFixture): void {
  const connector = plugin.connector;
  if (!connector) throw new Error(`${plugin.manifest.id} has no connector capability`);
  const id = plugin.manifest.id;
  const signal = new AbortController().signal;
  const fresh = () => createMemoryContext(id, fixture.files);
  const read = (ctx: PluginContext, locator: string, cursor: string | null) =>
    connector.readChanges(ctx, { locator, cursor }, signal);
  const discovered = () => connector.discover(fresh().ctx, fixture.root);
  const textOf = (locator: string) => fixture.files[locator] ?? "";

  describe(`${id} connector contract`, () => {
    it("manifest is valid, compatible with the host and declares formats", () => {
      const parsed = parseManifest(plugin.manifest);
      expect(parsed.ok ? [] : parsed.issues).toEqual([]);
      expect(checkCompatibility(plugin.manifest.apiVersionRange)).toEqual({ ok: true });
      expect(plugin.manifest.capabilities).toContain("connector");
      expect(connector.parserVersion).not.toBe("");
      expect(connector.formats.length).toBeGreaterThan(0);
    });

    it("diagnose reports the fixture root as ok and a missing root as not_found", async () => {
      const { ctx } = fresh();
      expect((await connector.diagnose(ctx, fixture.root)).status).toBe("ok");
      expect((await connector.diagnose(ctx, `${fixture.root}-missing`)).status).toBe("not_found");
    });

    it("discover returns sessions and reads no further than the first line of each file", async () => {
      const { ctx, fs } = fresh();
      const sessions = await connector.discover(ctx, fixture.root);
      expect(sessions.length).toBeGreaterThan(0);
      for (const session of sessions) expect(fixture.files[session.locator]).toBeDefined();
      for (const r of fs.reads) {
        const text = textOf(r.path);
        const newline = text.indexOf("\n");
        const limit = newline === -1 ? text.length + HEAD_WINDOW : newline + 1 + HEAD_WINDOW;
        expect(r.end ?? Number.POSITIVE_INFINITY, `read of ${r.path} must be bounded`).toBeLessThanOrEqual(limit);
      }
    });

    it("re-reading with the same cursor returns the same page", async () => {
      for (const session of await discovered()) {
        const { ctx } = fresh();
        const first = await read(ctx, session.locator, null);
        expect(await read(ctx, session.locator, null)).toEqual(first);
        const after = await read(ctx, session.locator, first.cursor);
        expect(await read(ctx, session.locator, first.cursor)).toEqual(after);
      }
    });

    it("a cursor at the end of the file gives an empty page", async () => {
      for (const session of await discovered()) {
        const { ctx } = fresh();
        const end = String(endOfComplete(textOf(session.locator)));
        const page = await read(ctx, session.locator, end);
        expect(page).toMatchObject({ messages: [], hasMore: false, issues: [] });
        expect(cursorOffset(page.cursor)).toBe(Number(end));
      }
    });

    it("a partial last line is neither returned nor advances the cursor", async () => {
      for (const session of await discovered()) {
        const { ctx, fs } = fresh();
        const text = textOf(session.locator);
        const complete = await read(ctx, session.locator, null);
        expect(cursorOffset(complete.cursor)).toBe(endOfComplete(text));
        fs.write(session.locator, `${text}{"partial`);
        const reread = await read(ctx, session.locator, null);
        expect(reread).toMatchObject({ messages: complete.messages, hasMore: complete.hasMore, issues: complete.issues });
        expect(cursorOffset(reread.cursor)).toBe(cursorOffset(complete.cursor));
      }
    });

    it("a file shorter than the cursor is reported as truncated and read from the start", async () => {
      const target = (await discovered()).find((s) => {
        const text = textOf(s.locator);
        return text.lastIndexOf("\n", endOfComplete(text) - 2) !== -1;
      });
      if (!target) throw new Error("fixture needs a session with at least two complete lines");
      const text = textOf(target.locator);
      const end = endOfComplete(text);
      const { ctx, fs } = fresh();
      fs.write(target.locator, text.slice(0, text.lastIndexOf("\n", end - 2) + 1));
      const fromStart = await read(ctx, target.locator, null);
      const actual = await read(ctx, target.locator, String(end));
      expect(actual.issues).toContainEqual(expect.objectContaining({ kind: "truncated", locator: target.locator }));
      expect(actual.messages).toEqual(fromStart.messages);
      expect(actual.cursor).toBe(fromStart.cursor);
    });
  });
}
