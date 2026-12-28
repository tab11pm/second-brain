import { describe, expect, it } from "vitest";
import { SbError } from "@second-brain/plugin-sdk";
import { classifyFailure, codexError, createEventReader } from "./events";

const message = (text: string) =>
  JSON.stringify({ type: "item.completed", item: { id: "1", type: "agent_message", text } });

function errorOf(fn: () => unknown): SbError {
  try {
    fn();
  } catch (e) {
    if (e instanceof SbError) return e;
    throw e;
  }
  throw new Error("expected a throw");
}

describe("createEventReader", () => {
  it("rejects a tool call in the stream at once", () => {
    const reader = createEventReader();
    const line = '{"type":"item.started","item":{"id":"1","type":"command_execution","command":"ls"}}';
    expect(() => reader.push(line)).toThrow(expect.objectContaining({ code: "unsafe_output", retryable: false }));
  });

  it("returns the last agent message and the usage", () => {
    const reader = createEventReader();
    reader.push('{"type":"thread.started","thread_id":"t"}');
    reader.push('{"type":"item.started","item":{"id":"0","type":"reasoning","text":"hm"}}');
    reader.push(message("first"));
    reader.push(message("second"));
    reader.push(
      '{"type":"turn.completed","usage":{"input_tokens":13031,"cached_input_tokens":0,"output_tokens":192}}',
    );
    expect(reader.finish()).toEqual({ text: "second", usage: { inputTokens: 13031, outputTokens: 192 } });
  });

  it("returns null usage when the turn has none", () => {
    const reader = createEventReader();
    reader.push(message("{}"));
    expect(reader.finish()).toEqual({ text: "{}", usage: null });
  });

  it("ignores unknown top-level event types", () => {
    const reader = createEventReader();
    reader.push('{"type":"something.new","x":1}');
    reader.push(message("ok"));
    expect(reader.finish().text).toBe("ok");
  });

  it("gives invalid_output with reason no_answer when the stream has no message", () => {
    const reader = createEventReader();
    reader.push('{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}');
    expect(errorOf(() => reader.finish())).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "no_answer" } });
  });

  it("gives invalid_output with reason stream for a broken line that starts with {", () => {
    const reader = createEventReader();
    expect(errorOf(() => reader.push("{not json"))).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "stream" } });
  });

  it("skips noise lines that do not start with {, before and between events", () => {
    const reader = createEventReader();
    reader.push("mise WARN loading tools");
    reader.push(message("first"));
    reader.push("  npm notice update available");
    reader.push(message("{\"a\":1}"));
    reader.push("Done.");
    expect(reader.finish().text).toBe('{"a":1}');
  });

  it("a tool event after noise is still rejected", () => {
    const reader = createEventReader();
    reader.push("mise WARN noise");
    const line = '{"type":"item.started","item":{"id":"1","type":"command_execution","command":"ls"}}';
    expect(() => reader.push(line)).toThrow(expect.objectContaining({ code: "unsafe_output" }));
  });

  it("throws the classified error on turn.failed", () => {
    const reader = createEventReader();
    const line = '{"type":"turn.failed","error":{"message":"You have hit your usage limit"}}';
    expect(errorOf(() => reader.push(line))).toMatchObject({ code: "quota_exceeded", retryable: true });
  });

  it("does not throw on a top-level error that is only a reconnect notice", () => {
    const reader = createEventReader();
    reader.push('{"type":"error","message":"Reconnecting... 1/5"}');
    reader.push(message("ok"));
    expect(reader.finish().text).toBe("ok");
  });

  it("throws the remembered top-level error when no message arrives", () => {
    const reader = createEventReader();
    reader.push('{"type":"error","message":"Not logged in"}');
    expect(errorOf(() => reader.finish())).toMatchObject({ code: "codex_not_logged_in", retryable: false });
  });

  it("classifies the remembered error when turn.failed has no message", () => {
    const reader = createEventReader();
    reader.push('{"type":"error","message":"You have hit your usage limit"}');
    expect(errorOf(() => reader.push('{"type":"turn.failed","error":{}}'))).toMatchObject({
      code: "quota_exceeded",
      retryable: true,
    });
  });

  it("gives invalid_output when the only error event has no message text", () => {
    const reader = createEventReader();
    reader.push('{"type":"error"}');
    expect(errorOf(() => reader.finish())).toMatchObject({ code: "invalid_output", retryable: true });
  });
});

describe("classifyFailure", () => {
  it.each([
    ["usage limit reached", "quota_exceeded", true],
    ["Rate limit exceeded", "quota_exceeded", true],
    ["quota gone", "quota_exceeded", true],
    ["not logged in", "codex_not_logged_in", false],
    ["Unauthorized", "codex_not_logged_in", false],
    ["HTTP 401", "codex_not_logged_in", false],
    ["request 4012 failed", "provider_unavailable", true],
    ["error: unexpected argument '--ephemeral'", "codex_outdated", false],
    ["unknown feature flag", "codex_outdated", false],
    ["something else broke", "provider_unavailable", true],
  ])("%s -> %s", (text, code, retryable) => {
    expect(classifyFailure(text)).toMatchObject({ code, retryable });
  });

  it("never puts the raw text into the message", () => {
    const raw = "secret-session-text usage limit";
    expect(classifyFailure(raw).message).not.toContain("secret-session-text");
    expect(classifyFailure(raw).message).not.toContain("usage limit");
  });
});

describe("codexError", () => {
  it("builds a fixed Russian message with the retry rule", () => {
    const e = codexError("timeout");
    expect(e).toBeInstanceOf(SbError);
    expect(e.code).toBe("timeout");
    expect(e.retryable).toBe(true);
    expect(e.message).toMatch(/[а-яё]/i);
  });

  it("marks the non-retryable codes", () => {
    for (const code of ["codex_not_found", "codex_not_logged_in", "codex_api_key_login", "codex_outdated", "unsafe_output"] as const) {
      expect(codexError(code).retryable).toBe(false);
    }
  });
});
