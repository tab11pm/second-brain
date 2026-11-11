import {
  SbError,
  type ConnectorCapability,
  type DiscoveredSession,
  type PluginContext,
  type SourceIssue,
  type SourceMessage,
} from "@second-brain/plugin-sdk";
import { strings } from "./strings";

const HEAD_WINDOW = 1024;
const ROLES: readonly string[] = ["user", "assistant", "tool", "system"];

// undefined means the line is not JSON.
function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRole(value: unknown): value is SourceMessage["role"] {
  return typeof value === "string" && ROLES.includes(value);
}

function parseHeader(line: string): { id: string; project: string } | null {
  const obj = parseJson(line);
  if (!isRecord(obj) || typeof obj.id !== "string" || typeof obj.project !== "string") return null;
  return { id: obj.id, project: obj.project };
}

type LineResult =
  | { kind: "message"; message: SourceMessage }
  | { kind: "skip" }
  | { kind: "invalid_json" }
  | { kind: "incomplete" };

function parseMessage(line: string, order: number): LineResult {
  // Line 1 (offset 0) is the header that discover reads, so it is never a message.
  if (order === 0 || line.trim() === "") return { kind: "skip" };
  const obj = parseJson(line);
  if (obj === undefined) return { kind: "invalid_json" };
  if (!isRecord(obj)) return { kind: "incomplete" };
  const { id, role, text, timestamp } = obj;
  if (typeof id !== "string" || typeof text !== "string" || !isRole(role)) return { kind: "incomplete" };
  return {
    kind: "message",
    message: {
      externalId: id,
      role,
      order,
      text,
      eventAt: typeof timestamp === "string" ? timestamp : null,
    },
  };
}

// Reads windows until the first newline, so a session's header is read without loading the file.
async function readFirstLine(ctx: PluginContext, path: string): Promise<string> {
  let head = "";
  for (let start = 0; ; start += HEAD_WINDOW) {
    const chunk = await ctx.fs.readText(path, { start, end: start + HEAD_WINDOW });
    const newline = chunk.indexOf("\n");
    if (newline !== -1) return head + chunk.slice(0, newline);
    head += chunk;
    if (chunk.length < HEAD_WINDOW) return head;
  }
}

export const connector: ConnectorCapability = {
  parserVersion: "example-1",
  formats: ["json-sessions-demo"],
  defaultRoots: (platform) =>
    platform === "win32" ? ["C:\\Users\\demo\\json-sessions"] : ["/home/demo/json-sessions"],

  async discover(ctx, root) {
    const sessions: DiscoveredSession[] = [];
    for (const file of await ctx.fs.list(root)) {
      if (file.kind !== "file" || !file.path.endsWith(".json")) continue;
      const head = parseHeader(await readFirstLine(ctx, file.path));
      if (!head) continue;
      sessions.push({
        externalId: head.id,
        projectPath: head.project,
        title: null,
        lastActivityAt: null,
        sizeBytes: file.size,
        locator: file.path,
      });
    }
    return sessions;
  },

  async readChanges(ctx, req, signal) {
    if (signal.aborted) throw signal.reason;
    if (req.cursor !== null && !/^\d+$/.test(req.cursor)) {
      throw new SbError({ code: "invalid_cursor", message: strings.invalidCursor, retryable: false });
    }
    const entry = await ctx.fs.stat(req.locator);
    if (!entry) throw new SbError({ code: "not_found", message: strings.fileMissing, retryable: false });

    const issues: SourceIssue[] = [];
    let start = Number(req.cursor ?? 0);
    if (start > entry.size) {
      issues.push({ kind: "truncated", locator: req.locator, detail: strings.truncated });
      start = 0;
    }
    const text = await ctx.fs.readText(req.locator, { start });
    if (signal.aborted) throw signal.reason;

    // shortcut: one read returns every complete line, fine for demo-sized files. Upgrade to paged reads (see plugins/codex) for large files.
    const end = text.lastIndexOf("\n") + 1;
    const messages: SourceMessage[] = [];
    let pos = 0;
    while (pos < end) {
      const newline = text.indexOf("\n", pos);
      const order = start + pos;
      const result = parseMessage(text.slice(pos, newline), order);
      pos = newline + 1;
      if (result.kind === "message") messages.push(result.message);
      else if (result.kind === "invalid_json") {
        issues.push({ kind: "unknown_format", locator: req.locator, detail: strings.badLine(order) });
      } else if (result.kind === "incomplete") {
        issues.push({ kind: "incomplete_record", locator: req.locator, detail: strings.incomplete(order) });
      }
    }
    return { messages, cursor: String(start + end), hasMore: false, issues };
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
