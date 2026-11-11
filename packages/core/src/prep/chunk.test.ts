import { expect, test } from "vitest";
import { chunkMessages } from "./chunk";

test("chunks respect message boundaries", () => {
  const chunks = chunkMessages(
    [
      { id: "a", text: "x".repeat(400) },
      { id: "b", text: "y".repeat(400) },
      { id: "c", text: "z".repeat(400) },
    ],
    1000,
  );
  expect(chunks).toEqual([
    {
      refs: [
        { messageId: "a", start: 0, end: 400 },
        { messageId: "b", start: 0, end: 400 },
      ],
    },
    { refs: [{ messageId: "c", start: 0, end: 400 }] },
  ]);
});

test("oversized message is split into ranges", () => {
  const refs = chunkMessages([{ id: "a", text: "x".repeat(2500) }], 1000).flatMap((c) => c.refs);
  expect(refs).toEqual([
    { messageId: "a", start: 0, end: 1000 },
    { messageId: "a", start: 1000, end: 2000 },
    { messageId: "a", start: 2000, end: 2500 },
  ]);
});

test("oversized message is cut after the last space inside the window", () => {
  const refs = chunkMessages([{ id: "a", text: `${"a".repeat(900)} ${"b".repeat(300)}` }], 1000).flatMap(
    (c) => c.refs,
  );
  expect(refs).toEqual([
    { messageId: "a", start: 0, end: 901 },
    { messageId: "a", start: 901, end: 1201 },
  ]);
});

test("oversized message is cut at max when the last space is outside the window", () => {
  const refs = chunkMessages([{ id: "a", text: `${"a".repeat(100)} ${"b".repeat(1200)}` }], 1000).flatMap(
    (c) => c.refs,
  );
  expect(refs.slice(0, 1)).toEqual([{ messageId: "a", start: 0, end: 1000 }]);
});

test("no text is dropped", () => {
  const msgs = [
    { id: "a", text: "lorem ipsum ".repeat(250) },
    { id: "b", text: "" },
    { id: "c", text: "dolor sit amet ".repeat(200) },
  ];
  const chunks = chunkMessages(msgs, 1000);
  const byId = new Map(msgs.map((m) => [m.id, m.text]));
  const rebuilt = chunks
    .flatMap((c) => c.refs)
    .map((r) => byId.get(r.messageId)!.slice(r.start, r.end))
    .join("");
  expect(rebuilt).toBe(msgs.map((m) => m.text).join(""));
  for (const chunk of chunks) {
    expect(chunk.refs.reduce((n, r) => n + (r.end - r.start), 0)).toBeLessThanOrEqual(1000);
  }
});

test("empty message yields one empty ref in the current chunk", () => {
  expect(
    chunkMessages(
      [
        { id: "a", text: "x" },
        { id: "e", text: "" },
      ],
      10,
    ),
  ).toEqual([
    {
      refs: [
        { messageId: "a", start: 0, end: 1 },
        { messageId: "e", start: 0, end: 0 },
      ],
    },
  ]);
});

test("throws for maxChars below 1", () => {
  expect(() => chunkMessages([], 0)).toThrow();
});
