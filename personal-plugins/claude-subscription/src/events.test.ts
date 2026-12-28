import { describe, expect, it } from "vitest";
import { SbError } from "@second-brain/plugin-sdk";
import { createEventReader, failureFromStderr, neutralError } from "./events";

const INIT = JSON.stringify({ type: "system", subtype: "init", tools: ["StructuredOutput"], mcp_servers: [], apiKeySource: "none" });
const USAGE = { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 5 };
const success = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: { cards: [] }, usage: USAGE, permission_denials: [], ...patch });

// Feeds lines to a reader and returns the first error code, or the finished answer.
function read(lines: string[]): unknown {
  const reader = createEventReader();
  try {
    for (const line of lines) reader.push(line);
    return reader.finish();
  } catch (e) {
    return e;
  }
}
const codeOf = (x: unknown) => (x instanceof SbError ? x.code : undefined);
const thrown = (fn: () => void): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
};

describe("claude stream reader: a good run", () => {
  it("returns structured_output and sums the three input token counts", () => {
    expect(read([INIT, success()])).toEqual({ output: { cards: [] }, usage: { inputTokens: 60, outputTokens: 5 } });
  });

  it("reads the JSON of the result text when there is no structured_output", () => {
    expect(read([INIT, success({ structured_output: undefined, result: '```json\n{"cards": []}\n```' })])).toEqual({
      output: { cards: [] },
      usage: { inputTokens: 60, outputTokens: 5 },
    });
  });

  it("skips noise lines and accepts a StructuredOutput tool call", () => {
    const tool = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: {} }] } });
    expect(read(["mise WARN loading", INIT, "npm notice", tool, success()])).toMatchObject({ output: { cards: [] } });
  });

  it("ignores other system events and a success with no usage gives null usage", () => {
    const usage = read([JSON.stringify({ type: "system", subtype: "hook" }), INIT, success({ usage: undefined })]);
    expect(usage).toEqual({ output: { cards: [] }, usage: null });
  });
});

describe("claude stream reader: the init event fails closed", () => {
  it("another tool in init is unsafe_output", () => {
    const init = JSON.stringify({ type: "system", subtype: "init", tools: ["StructuredOutput", "Bash"], mcp_servers: [], apiKeySource: "none" });
    expect(codeOf(read([init, success()]))).toBe("unsafe_output");
  });

  it("an MCP server in init is unsafe_output", () => {
    const init = JSON.stringify({ type: "system", subtype: "init", tools: ["StructuredOutput"], mcp_servers: [{ name: "x" }], apiKeySource: "none" });
    expect(codeOf(read([init, success()]))).toBe("unsafe_output");
  });

  it("an API key as the key source is cli_api_key_login", () => {
    const init = JSON.stringify({ type: "system", subtype: "init", tools: ["StructuredOutput"], mcp_servers: [], apiKeySource: "ANTHROPIC_API_KEY" });
    expect(codeOf(read([init, success()]))).toBe("cli_api_key_login");
  });

  it("a result or an assistant event before a valid init is unsafe_output", () => {
    expect(codeOf(read([success()]))).toBe("unsafe_output");
    expect(codeOf(read([JSON.stringify({ type: "assistant", message: { content: [] } }), INIT, success()]))).toBe("unsafe_output");
  });

  it("a run whose init never came is unsafe_output, not an answer", () => {
    expect(codeOf(read([success(), INIT]))).toBe("unsafe_output");
  });
});

describe("claude stream reader: tool use and answers", () => {
  it("a tool other than StructuredOutput is unsafe_output at once", () => {
    const tool = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: {} }] } });
    const reader = createEventReader();
    reader.push(INIT);
    expect(codeOf(thrown(() => reader.push(tool)))).toBe("unsafe_output");
  });

  it("no result event is invalid_output with reason no_answer", () => {
    expect(read([INIT])).toMatchObject({ code: "invalid_output", details: { reason: "no_answer" } });
  });

  it("an empty result text is no_answer, and a text that is not JSON is not_json", () => {
    expect(read([INIT, success({ structured_output: undefined, result: "" })])).toMatchObject({ details: { reason: "no_answer" } });
    expect(read([INIT, success({ structured_output: undefined, result: "просто текст" })])).toMatchObject({
      code: "invalid_output",
      details: { reason: "not_json" },
    });
  });

  it("a broken { line is invalid_output with reason stream", () => {
    expect(read([INIT, '{"type": "assistant", '])).toMatchObject({ code: "invalid_output", details: { reason: "stream" } });
  });
});

describe("claude stream reader: errors are classified by the error name or the text", () => {
  const assistantError = (error: string, text = "") =>
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text }] }, error });
  const failedResult = (text: string) => success({ subtype: "error_during_execution", is_error: true, result: text });

  it.each([
    ["rate_limit", "quota_exceeded"],
    ["authentication_failed", "cli_not_logged_in"],
    ["oauth_org_not_allowed", "cli_not_logged_in"],
    ["model_not_found", "provider_unavailable"],
    ["server_error", "provider_unavailable"],
    ["overloaded", "provider_unavailable"],
    ["unknown", "provider_unavailable"],
  ])("assistant error %s is %s", (error, code) => {
    expect(codeOf(read([INIT, assistantError(error)]))).toBe(code);
  });

  it.each([
    ["You've hit your session limit", "quota_exceeded"],
    ["Claude AI usage limit reached", "quota_exceeded"],
    ["weekly limit", "quota_exceeded"],
    ["You have hit your org limit", "quota_exceeded"],
    ["Not logged in · Please run /login", "cli_not_logged_in"],
    ["Overloaded", "provider_unavailable"],
  ])("a failed result %j is %s", (text, code) => {
    expect(codeOf(read([INIT, failedResult(text)]))).toBe(code);
  });

  it("a result that never matched the schema is invalid_output with reason schema, not a provider error", () => {
    expect(read([INIT, success({ subtype: "error_max_structured_output_retries", is_error: true, result: "usage limit reached" })])).toMatchObject({
      code: "invalid_output",
      details: { reason: "schema", paths: [] },
    });
  });

  it("is_error wins over a success subtype", () => {
    expect(codeOf(read([INIT, success({ is_error: true, result: "usage limit reached" })]))).toBe("quota_exceeded");
  });

  it("the raw text never reaches the error message", () => {
    const err = read([INIT, failedResult("You've hit your session limit for user@example.com")]) as SbError;
    expect(err.message).not.toContain("example.com");
    expect(JSON.stringify(err)).not.toContain("example.com");
  });

  it("stderr: an unknown option is cli_outdated, a login text is cli_not_logged_in, anything else provider_unavailable", () => {
    expect(failureFromStderr("error: unknown option '--safe-mode'").code).toBe("cli_outdated");
    expect(failureFromStderr("Please run /login").code).toBe("cli_not_logged_in");
    expect(failureFromStderr("boom").code).toBe("provider_unavailable");
  });
});

describe("neutralError", () => {
  it("renames the Codex codes and keeps the rest", () => {
    expect(neutralError(new SbError({ code: "codex_not_found", message: "Codex", retryable: false }))).toMatchObject({
      code: "cli_not_found",
      message: "Программа не найдена. Установите её или укажите путь в настройках модели.",
    });
    expect(String(neutralError(new SbError({ code: "codex_api_key_login", message: "Codex", retryable: false })))).not.toContain("Codex");
    expect(neutralError(new SbError({ code: "timeout", message: "x", retryable: true }))).toMatchObject({ code: "timeout", retryable: true });
    expect(neutralError(new Error("plain"))).toBeInstanceOf(Error);
  });
});
