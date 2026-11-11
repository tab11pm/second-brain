import { fakeContext } from "@second-brain/core/testing";
import openaiCompatible from "@second-brain/plugin-openai-compatible";
import type { ProviderConfig } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { createFakeLlmFetch } from "./fake-llm";
import type { DemoFlags } from "./simulator";
import { PREPARED_CARDS } from "./seed/prepared-cards";

// The real provider module runs against the demo endpoint; only ctx.fetch is replaced.
const llm = openaiCompatible.llmProvider;
if (!llm) throw new Error("openai-compatible must expose llmProvider");

const cfg: ProviderConfig = {
  baseUrl: "https://demo.invalid/v1",
  model: "demo-model",
  apiKey: "sk-DEMO-not-a-real-key-0000",
  timeoutMs: 5_000,
  maxInputChars: 10_000,
};

const signal = () => new AbortController().signal;

function setup() {
  const flags: DemoFlags = { keyError: false, offline: false, parserError: false, speed: 0 };
  const ctx = { ...fakeContext(), fetch: createFakeLlmFetch({ flags: () => flags, prepared: PREPARED_CARDS }) };
  return { flags, ctx };
}

describe("openai-compatible provider against the demo endpoint", () => {
  test("testConnection resolves", async () => {
    const { ctx } = setup();
    await expect(llm.testConnection(ctx, cfg, signal())).resolves.toBeUndefined();
  });

  test("generate returns parsed output and usage", async () => {
    const { ctx } = setup();
    const user = "Session: demo-integration\n[m:msg-1] user: hello from the demo";
    const result = await llm.generate(ctx, cfg, { system: "cards", user, jsonSchema: {} }, signal());
    expect(result.output).toMatchObject({
      cards: [{ atoms: [{ type: "fact", refs: ["m:msg-1"] }] }],
    });
    expect(result.usage).toEqual({ inputTokens: expect.any(Number), outputTokens: expect.any(Number) });
  });

  test("keyError flag gives auth_failed", async () => {
    const { flags, ctx } = setup();
    flags.keyError = true;
    await expect(llm.testConnection(ctx, cfg, signal())).rejects.toMatchObject({ code: "auth_failed" });
  });

  test("offline flag gives network_unavailable", async () => {
    const { flags, ctx } = setup();
    flags.offline = true;
    await expect(llm.testConnection(ctx, cfg, signal())).rejects.toMatchObject({ code: "network_unavailable" });
  });
});
