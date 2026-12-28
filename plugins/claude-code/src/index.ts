import {
  definePlugin,
  SbError,
  type ConnectorCapability,
  type DiscoveredSession,
  type FsEntry,
  type PluginContext,
  type PluginManifest,
  type SourceIssue,
} from "@second-brain/plugin-sdk";
import { parseClaudeHead, parseClaudeLine, parsePage } from "./parse";
import { strings } from "./strings";

const HEAD_WINDOW = 1024;
const PAGE_WINDOW = 512 * 1024;
const MAX_LINE_WINDOW = 8 * 1024 * 1024;

function readCursor(cursor: string | null): { offset: number; size: number | null; mtime: string | null } {
  if (cursor === null) return { offset: 0, size: null, mtime: null };
  if (/^\d+$/.test(cursor)) return { offset: Number(cursor), size: null, mtime: null };
  if (!cursor.startsWith("v1:")) throw new SbError({ code: "invalid_cursor", message: strings.invalidCursor, retryable: false });
  try {
    const value = JSON.parse(decodeURIComponent(cursor.slice(3))) as { offset: number; size: number; mtime: string };
    if (!Number.isSafeInteger(value.offset) || value.offset < 0 || !Number.isSafeInteger(value.size) || value.size < 0 || typeof value.mtime !== "string") throw new Error();
    return value;
  } catch {
    throw new SbError({ code: "invalid_cursor", message: strings.invalidCursor, retryable: false });
  }
}

function writeCursor(offset: number, entry: FsEntry): string {
  return `v1:${encodeURIComponent(JSON.stringify({ offset, size: entry.size, mtime: entry.mtime }))}`;
}

async function skipOversizedLine(ctx: PluginContext, path: string, start: number, entrySize: number): Promise<number | null> {
  for (let offset = start; offset < entrySize; offset += 64 * 1024) {
    const chunk = await ctx.fs.readText(path, { start: offset, end: offset + 64 * 1024 });
    const newline = chunk.indexOf("\n");
    if (newline >= 0) return offset + newline + 1;
    if (chunk.length < 64 * 1024) return null;
  }
  return null;
}

const manifest: PluginManifest = {
  id: "claude-code",
  name: "Claude Code (демо)",
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  description: strings.manifestDescription,
  author: "Second Brain",
  license: "MIT",
  capabilities: ["connector"],
  entries: { backend: "src/index.ts" },
};

const connector: ConnectorCapability = {
  parserVersion: "2",
  formats: ["claude-code-session-jsonl", "claude-code-jsonl-demo"],
  defaultRoots: (platform) =>
    platform === "win32" ? ["C:\\Users\\demo\\.claude\\projects"] : ["/home/demo/.claude/projects"],

  async discover(ctx, root) {
    const sessions: DiscoveredSession[] = [];
    const visit = async (dir: string) => {
      let entries: FsEntry[];
      try { entries = await ctx.fs.list(dir); } catch { return; }
      for (const file of entries) {
        if (file.kind === "dir") {
          if (!file.path.endsWith("/subagents")) await visit(file.path);
          continue;
        }
        if (!file.path.endsWith(".jsonl")) continue;
        try {
          let sample = "";
          let head = null;
          let title: string | null = null;
          let activity: string | null = null;
          for (let start = 0; start < Math.min(file.size, 1024 * 1024) && !head; start += HEAD_WINDOW) {
            sample += await ctx.fs.readText(file.path, { start, end: start + HEAD_WINDOW });
            for (const line of sample.split("\n")) {
              head ??= parseClaudeHead(line);
              try {
                const record = JSON.parse(line) as Record<string, unknown>;
                if (record.type === "ai-title" && typeof record.aiTitle === "string") title = record.aiTitle;
                if (typeof record.timestamp === "string") activity = record.timestamp;
              } catch { /* Ignore incomplete lines during lightweight discovery. */ }
            }
          }
          if (head) sessions.push({ externalId: head.id, projectPath: head.cwd, title, lastActivityAt: activity ?? head.startedAt, sizeBytes: file.size, stamp: `${file.size}|${file.mtime}`, locator: file.path });
        } catch { /* A single inaccessible session does not block discovery. */ }
      }
    };
    try { await visit(root); } catch { /* Missing roots are diagnosed separately. */ }
    return sessions;
  },

  async readChanges(ctx, req, signal) {
    if (signal.aborted) throw signal.reason;
    const entry = await ctx.fs.stat(req.locator);
    if (!entry) throw new SbError({ code: "not_found", message: strings.fileMissing, retryable: false });

    const issues: SourceIssue[] = [];
    const saved = readCursor(req.cursor);
    let start = saved.offset;
    if (start > entry.size || (saved.size !== null && (entry.size < saved.size || (entry.size === saved.size && entry.mtime !== saved.mtime)))) {
      issues.push({ kind: "truncated", locator: req.locator, detail: strings.truncated });
      start = 0;
    }
    let text = await ctx.fs.readText(req.locator, { start, end: start + PAGE_WINDOW });
    while (text.length > 0 && !text.includes("\n") && text.length < MAX_LINE_WINDOW && start + text.length < entry.size) {
      const next = await ctx.fs.readText(req.locator, { start, end: Math.min(start + MAX_LINE_WINDOW, start + text.length + PAGE_WINDOW) });
      if (next.length <= text.length) break;
      text = next;
      if (text.includes("\n")) break;
    }
    if (signal.aborted) throw signal.reason;
    const page = parsePage(req.locator, text, start, parseClaudeLine);
    const trailing = text.slice(Math.max(0, page.cursor - start));
    const oversizedLine = trailing.length >= MAX_LINE_WINDOW && !trailing.includes("\n") && page.cursor < entry.size;
    const skippedCursor = oversizedLine ? await skipOversizedLine(ctx, req.locator, page.cursor + MAX_LINE_WINDOW, entry.size) : null;
    return {
      messages: page.messages,
      cursor: writeCursor(skippedCursor ?? page.cursor, entry),
      hasMore: page.hasMore || (page.cursor > start && text.length >= PAGE_WINDOW) || (skippedCursor !== null && skippedCursor < entry.size),
      issues: [...issues, ...page.issues, ...(oversizedLine ? [{ kind: "oversized_record" as const, locator: req.locator, detail: "Пропущена строка журнала размером более 8 МБ" }] : [])],
    };
  },

  async diagnose(ctx, root) {
    const entry = await ctx.fs.stat(root);
    if (!entry) return { status: "not_found", message: strings.notFound, expected: strings.expected };
    if (entry.kind !== "dir") {
      return { status: "unknown_format", message: strings.notDirectory, expected: strings.expected };
    }
    return { status: "ok", message: strings.ok, expected: strings.expected };
  },
};

export default definePlugin({ manifest, connector });
