import { describe, expect, it } from "vitest";
import { SbError, type PluginContext, type ProviderConfig } from "@second-brain/plugin-sdk";
import plugin from "./index";

const llm = plugin.llmProvider;
if (!llm) throw new Error("openai-compatible plugin has no llmProvider");

const cfg: ProviderConfig = {
  baseUrl: "https://llm.example.test/v1/",
  model: "demo-model",
  apiKey: "sk-DEMO-not-a-real-key-0000",
  timeoutMs: 1000,
  maxInputChars: 10_000,
};
const req = { system: "Системный промпт", user: "Пользовательский ввод", jsonSchema: { type: "object" } };
const signal = new AbortController().signal;
const ctxWith = (fetchImpl: typeof fetch) => ({ fetch: fetchImpl }) as unknown as PluginContext;
const fetchResolving = (response: Response) => (async () => response) as typeof fetch;
const fetchRejecting = (error: unknown) => (async () => Promise.reject(error)) as typeof fetch;

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );
}

describe("openai-compatible provider", () => {
  it("parses JSON content and usage", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ cards: [] }) } }],
          usage: { prompt_tokens: 12, completion_tokens: 7 },
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const result = await llm.generate(ctxWith(fetchImpl), cfg, req, signal);

    expect(result).toEqual({ output: { cards: [] }, usage: { inputTokens: 12, outputTokens: 7 } });
    expect(seen?.url).toBe("https://llm.example.test/v1/chat/completions");
    expect(new Headers(seen?.init?.headers).get("authorization")).toBe("Bearer sk-DEMO-not-a-real-key-0000");
    expect(JSON.parse(String(seen?.init?.body))).toEqual({
      model: "demo-model",
      messages: [
        { role: "system", content: 'Системный промпт\n\nJSON schema of the answer:\n{"type":"object"}' },
        { role: "user", content: "Пользовательский ввод" },
      ],
      response_format: { type: "json_schema", json_schema: { name: "cards", schema: { type: "object" } } },
    });
  });

  it("returns null usage when the provider omits it", async () => {
    const response = new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 });
    const result = await llm.generate(ctxWith(fetchResolving(response)), cfg, req, signal);
    expect(result.usage).toBeNull();
  });

  it("401 maps to auth_failed non-retryable", async () => {
    const response = new Response("{}", { status: 401 });
    const error = await errorOf(llm.generate(ctxWith(fetchResolving(response)), cfg, req, signal));
    expect(error).toBeInstanceOf(SbError);
    expect(error).toMatchObject({ code: "auth_failed", retryable: false, message: "Провайдер отклонил ключ (401)" });
  });

  it("network error maps to network_unavailable retryable", async () => {
    const error = await errorOf(llm.generate(ctxWith(fetchRejecting(new TypeError("fetch failed"))), cfg, req, signal));
    expect(error).toMatchObject({ code: "network_unavailable", retryable: true });
  });

  it("503 maps to provider_unavailable retryable", async () => {
    const error = await errorOf(
      llm.generate(ctxWith(fetchResolving(new Response("", { status: 503 }))), cfg, req, signal),
    );
    expect(error).toMatchObject({ code: "provider_unavailable", retryable: true });
  });

  it("invalid JSON content maps to invalid_output retryable with reason not_json", async () => {
    const response = new Response(JSON.stringify({ choices: [{ message: { content: "не JSON" } }] }), { status: 200 });
    const error = await errorOf(llm.generate(ctxWith(fetchResolving(response)), cfg, req, signal));
    expect(error).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "not_json" } });
  });

  describe("answer text", () => {
    const answer = (content: string) =>
      llm.generate(ctxWith(fetchResolving(new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }))), cfg, req, signal);

    it("takes the JSON out of a ```json fence", async () => {
      const result = await answer('```json\n{"cards": []}\n```');
      expect(result.output).toEqual({ cards: [] });
    });

    it("takes the JSON out of a bare fence", async () => {
      const result = await answer('```\n{"cards": []}\n```');
      expect(result.output).toEqual({ cards: [] });
    });

    it("takes the JSON out of prose around it", async () => {
      const result = await answer('Вот карточки: {"cards": []} Готово.');
      expect(result.output).toEqual({ cards: [] });
    });

    it("skips a leading <think> block", async () => {
      const result = await answer('<think>сначала подумаю {о своём}</think>\n{"cards": []}');
      expect(result.output).toEqual({ cards: [] });
    });

    it("plain text without JSON is not_json", async () => {
      const error = await errorOf(answer("просто текст"));
      expect(error).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "not_json" } });
    });

    it("an answer cut off by the token limit is truncated", async () => {
      const body = { choices: [{ finish_reason: "length", message: { content: '{"cards": [' } }] };
      const error = await errorOf(llm.generate(ctxWith(fetchResolving(new Response(JSON.stringify(body), { status: 200 }))), cfg, req, signal));
      expect(error).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "truncated" } });
    });

    it("the JSON schema is also in the system message, for servers that ignore response_format", async () => {
      let sent: { messages: { role: string; content: string }[] } | undefined;
      const fetchImpl = (async (_url: string, init?: RequestInit) => {
        sent = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { status: 200 });
      }) as typeof fetch;
      const schema = { type: "object", properties: { cards: { type: "array" } } };
      await llm.generate(ctxWith(fetchImpl), cfg, { ...req, jsonSchema: schema }, signal);
      expect(sent?.messages[0]?.content).toContain(`JSON schema of the answer:\n${JSON.stringify(schema)}`);
    });
  });

  it("timeout maps to timeout retryable", async () => {
    const hanging = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
    const error = await errorOf(llm.generate(ctxWith(hanging), { ...cfg, timeoutMs: 5 }, req, signal));
    expect(error).toMatchObject({ code: "timeout", retryable: true });
  });

  it("the caller's own abort is rethrown unchanged", async () => {
    const controller = new AbortController();
    const reason = new Error("остановлено пользователем");
    controller.abort(reason);
    const aborting = ((_url: string, init?: RequestInit) => Promise.reject(init?.signal?.reason)) as typeof fetch;
    const error = await errorOf(llm.generate(ctxWith(aborting), cfg, req, controller.signal));
    expect(error).toBe(reason);
  });

  it("testConnection calls GET /models with the key and resolves on 2xx", async () => {
    let seen: { url: string; method: string | undefined; auth: string | null } | undefined;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen = { url, method: init?.method, auth: new Headers(init?.headers).get("authorization") };
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await expect(llm.testConnection(ctxWith(fetchImpl), cfg, signal)).resolves.toBeUndefined();
    expect(seen).toEqual({
      url: "https://llm.example.test/v1/models",
      method: "GET",
      auth: "Bearer sk-DEMO-not-a-real-key-0000",
    });
  });
});

describe("openai-compatible model list", () => {
  const listing = (body: unknown) => fetchResolving(new Response(JSON.stringify(body), { status: 200 }));

  it("lists GET /models ids as names, deduped and sorted by id", async () => {
    let seen: { url: string; init: RequestInit | undefined } | undefined;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: [{ id: "gpt-b" }, { id: "gpt-a" }, { id: "gpt-b" }, { object: "model" }] }), { status: 200 });
    }) as typeof fetch;

    const models = await llm!.listModels!(ctxWith(fetchImpl), cfg, signal);

    expect(models).toEqual([
      { id: "gpt-a", name: "gpt-a" },
      { id: "gpt-b", name: "gpt-b" },
    ]);
    expect(seen?.url).toBe("https://llm.example.test/v1/models");
    expect(new Headers(seen?.init?.headers).get("authorization")).toBe("Bearer sk-DEMO-not-a-real-key-0000");
  });

  it("a body without a data list is invalid_output", async () => {
    const err = await errorOf(llm!.listModels!(ctxWith(listing({ models: [] })), cfg, signal));
    expect(err).toMatchObject({ code: "invalid_output" });
  });

  it("maps a rejected key the same way as a chat request", async () => {
    const err = await errorOf(llm!.listModels!(ctxWith(fetchResolving(new Response("", { status: 401 }))), cfg, signal));
    expect(err).toMatchObject({ code: "auth_failed" });
  });
});
