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
});
