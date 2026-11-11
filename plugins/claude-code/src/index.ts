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

async function listSessionFiles(ctx: PluginContext, dir: string): Promise<FsEntry[]> {
  const files: FsEntry[] = [];
  for (const entry of await ctx.fs.list(dir)) {
    if (entry.kind === "dir") files.push(...(await listSessionFiles(ctx, entry.path)));
    else if (entry.path.endsWith(".jsonl")) files.push(entry);
  }
  return files;
}

// Reads windows until the first newline, so a session's head is read without loading the file.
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

const connector: ConnectorCapability = {
  parserVersion: "demo-1",
  formats: ["claude-code-jsonl-demo"],
  defaultRoots: (platform) =>
    platform === "win32" ? ["C:\\Users\\demo\\.claude\\projects"] : ["/home/demo/.claude/projects"],

  async discover(ctx, root) {
    const sessions: DiscoveredSession[] = [];
    for (const file of await listSessionFiles(ctx, root)) {
      const head = parseClaudeHead(await readFirstLine(ctx, file.path));
      if (!head) continue;
      sessions.push({
        externalId: head.id,
        projectPath: head.cwd,
        title: null,
        lastActivityAt: head.startedAt,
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
    const page = parsePage(req.locator, text, start, parseClaudeLine);
    return {
      messages: page.messages,
      cursor: String(page.cursor),
      hasMore: page.hasMore,
      issues: [...issues, ...page.issues],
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
