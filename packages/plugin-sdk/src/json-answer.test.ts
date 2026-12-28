import { expect, test } from "vitest";
import { parseJsonAnswer } from "./json-answer";

test("reads JSON as is, from a fence, from prose, and past a leading <think> block", () => {
  expect(parseJsonAnswer('{"a":1}')).toEqual({ a: 1 });
  expect(parseJsonAnswer('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  expect(parseJsonAnswer('```\n{"a":1}\n```')).toEqual({ a: 1 });
  expect(parseJsonAnswer('Вот ответ: {"a":1} Готово.')).toEqual({ a: 1 });
  expect(parseJsonAnswer('<think>думаю {о своём}</think>\n{"a":1}')).toEqual({ a: 1 });
});

test("returns undefined when no shape reads as JSON", () => {
  expect(parseJsonAnswer("просто текст")).toBeUndefined();
  expect(parseJsonAnswer("}{")).toBeUndefined();
});
