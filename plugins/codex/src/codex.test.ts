/// <reference types="node" />
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FsEntry, ReadonlyFs } from "@second-brain/plugin-sdk";
import { describe, expect, it } from "vitest";
import { createMemoryContext, runConnectorContract } from "@second-brain/plugin-sdk/testing";
import plugin from "./index";

const root = "/fixture/codex/sessions";
const c1Path = `${root}/2026/11/10/rollout-c1.jsonl`;
const c2Path = `${root}/2026/11/11/rollout-c2.jsonl`;

function jsonl(...rows: unknown[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

const c1Text = jsonl(
  { type: "session_meta", id: "c1", cwd: "/work/atlas-api", started_at: "2026-11-10T09:00:00.000Z" },
  {
    type: "message",
    id: "m1",
    role: "user",
    content: "Почему после обновления токена выдаётся 401?",
    timestamp: "2026-11-10T09:01:00.000Z",
  },
  {
    type: "message",
    id: "m2",
    role: "assistant",
    content: "Проверьте срок жизни токена в конфиге.",
    timestamp: "2026-11-10T09:02:00.000Z",
  },
  { type: "message", id: "m3", role: "user", content: "Спасибо, помогло" },
);
const c2Text = jsonl(
  {
    type: "session_meta",
    id: "c2",
    cwd: "/work/pixel-notes",
    started_at: "2026-11-11T08:00:00.000Z",
    instructions: "x".repeat(1500),
  },
  { type: "turn_context", id: "t1" },
  { type: "message", id: "m4", role: "user", content: "Что с экспортом в Markdown?", timestamp: "2026-11-11T08:01:00.000Z" },
);
const files = { [c1Path]: c1Text, [c2Path]: c2Text };

runConnectorContract(plugin, { root, files });

const connector = plugin.connector;
if (!connector) throw new Error("codex plugin has no connector");
const signal = new AbortController().signal;
// Offset of the line that contains the marker, as the connector reports message order.
const lineStart = (text: string, marker: string) => text.lastIndexOf("\n", text.indexOf(marker)) + 1;
const cursorOffset = (cursor: string | null) => cursor?.startsWith("v1:") ? JSON.parse(decodeURIComponent(cursor.slice(3))).offset as number : Number(cursor ?? 0);

describe("codex connector", () => {
  it("parses messages with roles and null timestamp", async () => {
    const { ctx } = createMemoryContext("codex", files);
    const page = await connector.readChanges(ctx, { locator: c1Path, cursor: null }, signal);
    expect(page.messages).toEqual([
      {
        externalId: "m1",
        role: "user",
        order: lineStart(c1Text, '"id":"m1"'),
        text: "Почему после обновления токена выдаётся 401?",
        eventAt: "2026-11-10T09:01:00.000Z",
      },
      {
        externalId: "m2",
        role: "assistant",
        order: lineStart(c1Text, '"id":"m2"'),
        text: "Проверьте срок жизни токена в конфиге.",
        eventAt: "2026-11-10T09:02:00.000Z",
      },
      {
        externalId: "m3",
        role: "user",
        order: lineStart(c1Text, '"id":"m3"'),
        text: "Спасибо, помогло",
        eventAt: null,
      },
    ]);
    expect(page.issues).toEqual([]);
  });

  it("reports an invalid JSON line as unknown_format and does not import it", async () => {
    const { ctx, fs } = createMemoryContext("codex", files);
    fs.write(c1Path, `${c1Text}{broken\n`);
    const page = await connector.readChanges(ctx, { locator: c1Path, cursor: null }, signal);
    expect(page.issues).toEqual([
      { kind: "unknown_format", locator: c1Path, detail: `строка со смещением ${c1Text.length}` },
    ]);
    expect(page.messages.map((m) => m.externalId)).toEqual(["m1", "m2", "m3"]);
  });

  it("parses production session metadata, messages, and tool output", async () => {
    const path = `${root}/2026/11/12/rollout-real.jsonl`;
    const text = jsonl(
      { type: "session_meta", payload: { id: "real-1", cwd: "/tmp/work", timestamp: "2026-11-12T10:00:00Z" } },
      { type: "response_item", timestamp: "2026-11-12T10:01:00Z", payload: { id: "msg-1", type: "message", role: "user", content: [{ type: "input_text", text: "Find the compile failure" }] } },
      { type: "response_item", timestamp: "2026-11-12T10:02:00Z", payload: { type: "custom_tool_call_output", call_id: "call-1", output: [{ type: "text", text: "error: missing export" }] } },
      { type: "event_msg", payload: { type: "user_message", message: "duplicate event" } },
    );
    const { ctx } = createMemoryContext("codex", { [path]: text });
    const session = await connector.discover(ctx, root);
    expect(session.find((item) => item.externalId === "real-1")?.projectPath).toBe("/tmp/work");
    const page = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    expect(page.messages).toEqual([
      expect.objectContaining({ externalId: "msg-1", role: "user", text: "Find the compile failure" }),
      expect.objectContaining({ externalId: "call-1:output", role: "tool", text: "error: missing export" }),
    ]);
  });

  it("does not report more pages for a large incomplete tail or oversized line", async () => {
    const path = `${root}/partial.jsonl`;
    const { ctx, fs } = createMemoryContext("codex", { [path]: "" });
    const complete = Array.from({ length: 20 }, (_, index) => JSON.stringify({ type: "message", id: `m-${index}`, role: "user", content: "x".repeat(30_000) })).join("\n") + "\n";
    fs.write(path, `${complete}{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"${"x".repeat(600_000)}"}]}`);
    let page = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    const messages = [...page.messages];
    let pages = 1;
    while (page.hasMore && pages < 5) {
      page = await connector.readChanges(ctx, { locator: path, cursor: page.cursor }, signal);
      messages.push(...page.messages);
      pages += 1;
    }
    expect(page.hasMore).toBe(false);
    expect(cursorOffset(page.cursor)).toBe(complete.length);
    expect(messages).toHaveLength(20);
    fs.write(path, `${"x".repeat(8 * 1024 * 1024 + 8)}\n`);
    const oversized = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    expect(oversized.hasMore).toBe(false);
    expect(cursorOffset(oversized.cursor)).toBeGreaterThan(0);
    expect(oversized.issues.some((issue) => issue.kind === "oversized_record")).toBe(true);
  });

  it("replays a same-size rewrite when file mtime changes", async () => {
    const text = jsonl({ type: "message", id: "stable", role: "user", content: "alpha" });
    const { ctx, fs } = createMemoryContext("codex", { [c1Path]: text });
    const first = await connector.readChanges(ctx, { locator: c1Path, cursor: null }, signal);
    fs.write(c1Path, text.replace("alpha", "bravo"));
    const stat = ctx.fs.stat.bind(ctx.fs);
    ctx.fs.stat = async (path) => {
      const entry = await stat(path);
      return entry ? { ...entry, mtime: "2026-11-12T00:00:00.000Z" } : null;
    };
    const rewritten = await connector.readChanges(ctx, { locator: c1Path, cursor: first.cursor }, signal);
    expect(rewritten.messages).toContainEqual(expect.objectContaining({ externalId: "stable", text: "bravo" }));
    expect(rewritten.issues).toContainEqual(expect.objectContaining({ kind: "truncated" }));
  });
});

// Real files in a temporary folder: the stamp must follow size and mtime on disk.
function realFs(): ReadonlyFs {
  return {
    async list(dir: string): Promise<FsEntry[]> {
      const entries = await readdir(dir, { withFileTypes: true });
      return Promise.all(entries.map(async (e): Promise<FsEntry> => {
        const path = join(dir, e.name);
        const s = await stat(path);
        return { path, kind: e.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtime.toISOString() };
      }));
    },
    async stat(path: string): Promise<FsEntry | null> {
      try {
        const s = await stat(path);
        return { path, kind: s.isDirectory() ? "dir" : "file", size: s.size, mtime: s.mtime.toISOString() };
      } catch {
        return null;
      }
    },
    async readText(path: string, range: { start?: number; end?: number } = {}): Promise<string> {
      return (await readFile(path, "utf8")).slice(range.start, range.end);
    },
  };
}

describe("session stamps on disk", () => {
  it("discover stamps size and mtime, and a grown or re-dated file gets a new stamp", async () => {
    const dir = await mkdtemp(join(tmpdir(), "codex-stamp-"));
    try {
      const root = join(dir, "sessions/2026/11/10");
      const file = join(root, "rollout-s1.jsonl");
      await mkdir(root, { recursive: true });
      await writeFile(file, jsonl({ type: "session_meta", id: "s1", cwd: "/work/a", started_at: "2026-11-10T09:00:00.000Z" }));
      const ctx = { ...createMemoryContext("codex", {}).ctx, fs: realFs() };

      const [first] = await connector.discover(ctx, root);
      const size = (await stat(file)).size;
      expect(first?.stamp).toBe(`${size}|${(await stat(file)).mtime.toISOString()}`);

      await appendFile(file, jsonl({ type: "message", id: "m1", role: "user", content: "more", timestamp: "2026-11-10T09:01:00.000Z" }));
      const [grown] = await connector.discover(ctx, root);
      expect(grown?.stamp).not.toBe(first?.stamp);

      const later = new Date("2030-01-01T00:00:00.000Z");
      await utimes(file, later, later);
      const [redated] = await connector.discover(ctx, root);
      expect(redated?.stamp).not.toBe(grown?.stamp);
      expect(redated?.stamp).toBe(`${(await stat(file)).size}|${later.toISOString()}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
