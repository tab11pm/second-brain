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

test("toSerializedError recognizes SbError from a second SDK bundle without calling toJSON", () => {
  class PluginSbError extends Error {
    readonly code = "connector.failed";
    readonly retryable = true;
    toJSON() { throw new Error("must not be called"); }
    constructor() { super("Readable connector failure"); this.name = "SbError"; }
  }
  expect(toSerializedError(new PluginSbError())).toEqual({ code: "connector.failed", message: "Readable connector failure", retryable: true });
});

test("toSerializedError keeps details of an SbError from a second SDK bundle", () => {
  class PluginSbError extends Error {
    readonly code = "invalid_output";
    readonly retryable = true;
    readonly details = { reason: "schema", paths: ["cards.0.atoms.0.type"] };
    constructor() { super("invalid_output"); this.name = "SbError"; }
  }
  expect(toSerializedError(new PluginSbError())).toEqual({
    code: "invalid_output",
    message: "invalid_output",
    retryable: true,
    details: { reason: "schema", paths: ["cards.0.atoms.0.type"] },
  });
});
