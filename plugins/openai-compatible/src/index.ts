import {
  definePlugin,
  parseJsonAnswer,
  SbError,
  type LlmProviderCapability,
  type PluginContext,
  type PluginManifest,
  type ProviderConfig,
} from "@second-brain/plugin-sdk";

const manifest: PluginManifest = {
  id: "openai-compatible",
  name: "OpenAI-совместимый провайдер",
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  description: "Встроенный провайдер протокола chat/completions с JSON-схемой ответа. Совместимость с произвольными endpoint не обещается.",
  author: "Second Brain",
  license: "MIT",
  capabilities: ["llm-provider"],
  entries: { backend: "src/index.ts" },
};

interface ModelsResponse {
  data?: { id?: unknown }[];
}

interface ChatResponse {
  choices?: { finish_reason?: unknown; message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

function invalidOutput(reason: "not_json" | "truncated" = "not_json"): SbError {
  return new SbError({ code: "invalid_output", message: "Ответ провайдера не похож на JSON", retryable: true, details: { reason } });
}

// Maps HTTP and transport failures to SbError. The caller's own abort is rethrown unchanged.
async function send(
  ctx: PluginContext,
  cfg: ProviderConfig,
  signal: AbortSignal,
  path: string,
  init: { method: "GET" | "POST"; body?: string },
): Promise<Response> {
  const timeout = AbortSignal.timeout(cfg.timeoutMs);
  const headers: Record<string, string> = { authorization: `Bearer ${cfg.apiKey}` };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await ctx.fetch(`${cfg.baseUrl.replace(/\/+$/, "")}${path}`, {
      method: init.method,
      headers,
      body: init.body,
      signal: AbortSignal.any([signal, timeout]),
    });
  } catch (e) {
    if (signal.aborted) throw e;
    if (timeout.aborted) {
      throw new SbError({ code: "timeout", message: "Провайдер не ответил за отведённое время", retryable: true });
    }
    if (e instanceof TypeError) {
      throw new SbError({ code: "network_unavailable", message: "Провайдер недоступен по сети", retryable: true });
    }
    throw e;
  }
  if (res.ok) return res;
  const status = res.status;
  if (status === 401 || status === 403) {
    throw new SbError({ code: "auth_failed", message: `Провайдер отклонил ключ (${status})`, retryable: false });
  }
  if (status === 429 || status >= 500) {
    throw new SbError({ code: "provider_unavailable", message: `Провайдер временно недоступен (${status})`, retryable: true });
  }
  throw new SbError({ code: "provider_rejected", message: `Провайдер отклонил запрос (${status})`, retryable: false });
}

const llmProvider: LlmProviderCapability = {
  async testConnection(ctx, cfg, signal) {
    await send(ctx, cfg, signal, "/models", { method: "GET" });
  },

  async listModels(ctx, cfg, signal) {
    const res = await send(ctx, cfg, signal, "/models", { method: "GET" });
    let body: ModelsResponse | null;
    try {
      body = (await res.json()) as ModelsResponse | null;
    } catch {
      throw invalidOutput();
    }
    const data = body?.data;
    if (!Array.isArray(data)) throw invalidOutput();
    const ids = new Set<string>();
    for (const model of data) {
      if (typeof model?.id === "string" && model.id !== "") ids.add(model.id);
    }
    return [...ids].sort().map((id) => ({ id, name: id }));
  },

  async generate(ctx, cfg, req, signal) {
    const res = await send(ctx, cfg, signal, "/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: "system", content: `${req.system}\n\nJSON schema of the answer:\n${JSON.stringify(req.jsonSchema)}` },
          { role: "user", content: req.user },
        ],
        response_format: { type: "json_schema", json_schema: { name: "cards", schema: req.jsonSchema } },
      }),
    });
    let body: ChatResponse;
    try {
      body = (await res.json()) as ChatResponse;
    } catch {
      throw invalidOutput();
    }
    const choice = body.choices?.[0];
    // The token limit cut the answer off; the JSON cannot be complete.
    if (choice?.finish_reason === "length") throw invalidOutput("truncated");
    const content = choice?.message?.content;
    if (typeof content !== "string") throw invalidOutput();
    const output = parseJsonAnswer(content);
    if (output === undefined) throw invalidOutput();
    const prompt = body.usage?.prompt_tokens;
    const completion = body.usage?.completion_tokens;
    const usage =
      typeof prompt === "number" && typeof completion === "number"
        ? { inputTokens: prompt, outputTokens: completion }
        : null;
    return { output, usage };
  },
};

export default definePlugin({ manifest, llmProvider });
