import { describe, expect, it } from "vitest";
import { createMemoryContext, runConnectorContract } from "@second-brain/plugin-sdk/testing";
import plugin from "./index";

const root = "/fixture/claude/projects";
const u1Path = `${root}/-work-atlas-api/u1.jsonl`;
const u4Path = `${root}/-work-pixel-notes/u4.jsonl`;

function jsonl(...rows: unknown[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

const u1Text = jsonl(
  {
    type: "user",
    uuid: "u1",
    sessionId: "u1",
    cwd: "/work/atlas-api",
    timestamp: "2026-11-10T09:01:00.000Z",
    message: { content: "Почему падает сборка?" },
  },
  {
    type: "assistant",
    uuid: "u2",
    sessionId: "u1",
    cwd: "/work/atlas-api",
    timestamp: "2026-11-10T09:02:00.000Z",
    message: {
      content: [
        { type: "text", text: "Посмотрите лог" },
        { type: "tool_use", name: "Bash" },
        { type: "text", text: "и конфиг" },
      ],
    },
  },
  { type: "user", uuid: "u3", sessionId: "u1", cwd: "/work/atlas-api", message: { content: "Спасибо" } },
);
const u4Text = jsonl(
  {
    type: "user",
    uuid: "u4",
    sessionId: "u4",
    cwd: "/work/pixel-notes",
    timestamp: "2026-11-11T08:00:00.000Z",
    message: { content: "Экспорт в Markdown" },
  },
  { type: "summary", summary: "Экспорт" },
);
const files = { [u1Path]: u1Text, [u4Path]: u4Text };

runConnectorContract(plugin, { root, files });

const connector = plugin.connector;
if (!connector) throw new Error("claude-code plugin has no connector");
const signal = new AbortController().signal;
const cursorOffset = (cursor: string | null) => cursor?.startsWith("v1:") ? JSON.parse(decodeURIComponent(cursor.slice(3))).offset as number : Number(cursor ?? 0);

describe("claude-code connector", () => {
  it("groups by cwd from first line", async () => {
    const { ctx } = createMemoryContext("claude-code", files);
    const sessions = await connector.discover(ctx, root);
    expect(Object.fromEntries(sessions.map((s) => [s.externalId, s.projectPath]))).toEqual({
      u1: "/work/atlas-api",
      u4: "/work/pixel-notes",
    });
    expect(sessions.find((s) => s.externalId === "u1")).toMatchObject({
      locator: u1Path,
      title: null,
      lastActivityAt: "2026-11-10T09:02:00.000Z",
    });
  });

  it("keeps string content and joins text parts of array content with newlines", async () => {
    const { ctx } = createMemoryContext("claude-code", files);
    const page = await connector.readChanges(ctx, { locator: u1Path, cursor: null }, signal);
    expect(page.messages).toEqual([
      { externalId: "u1", role: "user", order: 0, text: "Почему падает сборка?", eventAt: "2026-11-10T09:01:00.000Z" },
      {
        externalId: "u2",
      role: "tool",
        order: u1Text.indexOf("\n") + 1,
      text: "Посмотрите лог\nBash\nи конфиг",
        eventAt: "2026-11-10T09:02:00.000Z",
      toolName: "Bash",
      },
      { externalId: "u3", role: "user", order: u1Text.indexOf("\n", u1Text.indexOf("\n") + 1) + 1, text: "Спасибо", eventAt: null },
    ]);
    expect(page.issues).toEqual([]);
  });

  it("finds production session metadata after initial records and retains tool results", async () => {
    const path = `${root}/-tmp-work/session-9.jsonl`;
    const text = jsonl(
      { type: "file-history-snapshot", sessionId: "session-9" },
      { type: "queue-operation", operation: "enqueue", content: "opaque" },
      { type: "user", uuid: "u-9", sessionId: "session-9", cwd: "/tmp/work", timestamp: "2026-11-12T10:00:00Z", message: { content: "Inspect the failing command" } },
      { type: "assistant", uuid: "a-9", sessionId: "session-9", timestamp: "2026-11-12T10:01:00Z", message: { id: "msg-9", content: [{ type: "tool_use", id: "call-9", name: "Bash", input: { command: "npm test" } }] } },
      { type: "user", uuid: "r-9", sessionId: "session-9", timestamp: "2026-11-12T10:02:00Z", message: { content: [{ type: "tool_result", tool_use_id: "call-9", content: "2 tests failed" }] } },
    );
    const { ctx } = createMemoryContext("claude-code", { [path]: text });
    const sessions = await connector.discover(ctx, root);
    expect(sessions.find((session) => session.externalId === "session-9")?.projectPath).toBe("/tmp/work");
    const page = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    expect(page.messages).toEqual([
      expect.objectContaining({ externalId: "u-9", role: "user", text: "Inspect the failing command" }),
      expect.objectContaining({ externalId: "a-9", role: "tool", toolName: "Bash", text: '{"command":"npm test"}' }),
      expect.objectContaining({ externalId: "r-9", role: "tool", text: "2 tests failed" }),
    ]);
  });

  it("does not spin on incomplete tails or oversized records", async () => {
    const path = `${root}/partial.jsonl`;
    const { ctx, fs } = createMemoryContext("claude-code", { [path]: "" });
    fs.write(path, `{"type":"assistant","uuid":"partial","message":{"content":"${"x".repeat(600_000)}"}}`);
    const partial = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    expect(partial.hasMore).toBe(false);
    expect(cursorOffset(partial.cursor)).toBe(0);
    fs.write(path, `${"x".repeat(8 * 1024 * 1024 + 8)}\n`);
    const oversized = await connector.readChanges(ctx, { locator: path, cursor: null }, signal);
    expect(oversized.hasMore).toBe(false);
    expect(cursorOffset(oversized.cursor)).toBeGreaterThan(0);
    expect(oversized.issues.some((issue) => issue.kind === "oversized_record")).toBe(true);
  });
});
