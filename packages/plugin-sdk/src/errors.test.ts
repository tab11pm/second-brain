import { expect, test } from "vitest";
import { SbError, toSerializedError } from "./errors";

test("SbError keeps its fields and serializes without undefined details", () => {
  const e = new SbError({ code: "c.x", message: "m", retryable: false });
  expect(e).toBeInstanceOf(SbError);
  expect(e).toBeInstanceOf(Error);
  expect(e.name).toBe("SbError");
  expect(e.toJSON()).toEqual({ code: "c.x", message: "m", retryable: false });
  expect(e.toJSON()).not.toHaveProperty("details");
});

test("toSerializedError keeps SbError fields and hides unknown errors", () => {
  const e = new SbError({ code: "c.x", message: "m", retryable: true, details: { a: 1 } });
  expect(toSerializedError(e)).toEqual({ code: "c.x", message: "m", retryable: true, details: { a: 1 } });
  expect(toSerializedError(new Error("secret"))).toEqual({
    code: "internal",
    message: "Внутренняя ошибка",
    retryable: false,
  });
});
