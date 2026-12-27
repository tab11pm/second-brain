import { expect, test } from "vitest";
import { toFtsQuery } from "./fts-query";

test("quotes literal tokens and caps query size", () => {
  expect(toFtsQuery('hello " OR * : world')).toBe('"hello" "or" "world"');
  expect(toFtsQuery("привет ёлка")).toBe('"привет" "елка"');
  expect(toFtsQuery("session* path.ts")).toBe('"session"* "path.ts"');
  expect(toFtsQuery(Array.from({ length: 20 }, (_, i) => `word${i}`).join(" "))?.split(" ").filter((part) => part.startsWith('"')).length).toBe(16);
  expect(toFtsQuery("*** /.:\\ -_")).toBeNull();
});

test.each([
  "x\" OR delete",
  '"*"',
  "OR AND NOT NEAR",
  "; DROP TABLE messages;",
  "-- comment",
])("never places FTS operators from query %s outside a quoted literal", (input) => {
  const query = toFtsQuery(input);
  if (query === null) return;
  expect(query.replace(/"[^"]*"\*?/g, "")).not.toMatch(/[;*]|\b(?:OR|AND|NOT|NEAR)\b/i);
});
