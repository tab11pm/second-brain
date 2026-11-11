import { expect, test } from "vitest";
import { tokenize } from "./tokenize";

test("case-insensitive cyrillic and latin", () => expect(tokenize("Ошибка JWT")).toEqual(["ошибка", "jwt"]));
test("folds yo to ye", () => expect(tokenize("ещё")).toEqual(["еще"]));
test("keeps paths and identifiers whole", () =>
  expect(tokenize("see src/auth/session.ts")).toEqual(expect.arrayContaining(["src/auth/session.ts", "session.ts", "auth"])));
test("special characters are not syntax", () => expect(tokenize('"NEAR( * )"')).toEqual(["near"]));
test("underscore is not a separator", () => expect(tokenize("ERR_CONNECTION_REFUSED")).toEqual(["err_connection_refused"]));
test("edge separators are stripped and empty tokens dropped", () => expect(tokenize("... end. -- ./x/")).toEqual(["end", "x"]));
test("duplicates keep first occurrence", () => expect(tokenize("jwt jwt auth")).toEqual(["jwt", "auth"]));
