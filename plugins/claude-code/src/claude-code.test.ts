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
      lastActivityAt: "2026-11-10T09:01:00.000Z",
    });
  });

  it("keeps string content and joins text parts of array content with newlines", async () => {
    const { ctx } = createMemoryContext("claude-code", files);
    const page = await connector.readChanges(ctx, { locator: u1Path, cursor: null }, signal);
    expect(page.messages).toEqual([
      { externalId: "u1", role: "user", order: 0, text: "Почему падает сборка?", eventAt: "2026-11-10T09:01:00.000Z" },
      {
        externalId: "u2",
        role: "assistant",
        order: u1Text.indexOf("\n") + 1,
        text: "Посмотрите лог\nи конфиг",
        eventAt: "2026-11-10T09:02:00.000Z",
      },
      { externalId: "u3", role: "user", order: u1Text.indexOf("\n", u1Text.indexOf("\n") + 1) + 1, text: "Спасибо", eventAt: null },
    ]);
    expect(page.issues).toEqual([]);
  });
});
