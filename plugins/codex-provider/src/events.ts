import { SbError } from "@second-brain/plugin-sdk";

export type CodexErrorCode =
  | "codex_not_found"
  | "codex_not_logged_in"
  | "codex_api_key_login"
  | "codex_outdated"
  | "unsafe_output"
  | "quota_exceeded"
  | "timeout"
  | "provider_unavailable"
  | "invalid_output";

export interface CodexResult {
  text: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

const RETRYABLE = new Set<CodexErrorCode>(["quota_exceeded", "timeout", "provider_unavailable", "invalid_output"]);

// Fixed texts: Codex's own words never reach the user or the logs.
const MESSAGES: Record<CodexErrorCode, string> = {
  codex_not_found: "Программа Codex не найдена. Установите Codex CLI.",
  codex_not_logged_in: "Codex не выполнил вход в ChatGPT. Войдите в Codex.",
  codex_api_key_login: "Codex вошёл по API-ключу, а не по подписке ChatGPT. Войдите через ChatGPT.",
  codex_outdated: "Версия Codex не поддерживает нужные параметры. Обновите Codex.",
  unsafe_output: "Codex попытался выполнить запрещённое действие. Запуск остановлен.",
  quota_exceeded: "Исчерпан лимит подписки ChatGPT. Повторите позже.",
  timeout: "Codex не ответил за отведённое время.",
  provider_unavailable: "Codex временно недоступен.",
  invalid_output: "Codex вернул ответ, который не удалось разобрать.",
};

export function codexError(code: CodexErrorCode, details?: Record<string, unknown>): SbError {
  return new SbError({ code, message: MESSAGES[code], retryable: RETRYABLE.has(code), details });
}

export function classifyFailure(text: string): SbError {
  if (/usage limit|rate limit|quota/i.test(text)) return codexError("quota_exceeded");
  if (/not logged in|unauthorized|\b401\b/i.test(text)) return codexError("codex_not_logged_in");
  if (/unexpected argument|unknown feature/i.test(text)) return codexError("codex_outdated");
  return codexError("provider_unavailable");
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const ALLOWED_ITEM_TYPES = new Set(["agent_message", "reasoning", "error"]);

// Reads the `codex exec --json` stream line by line; the first failure event throws.
// A top-level `error` may be a transient reconnect notice, so it is remembered, not thrown.
export function createEventReader(): { push(line: string): void; finish(): CodexResult; failureText(): string } {
  let text: string | null = null;
  let usage: CodexResult["usage"] = null;
  let pendingError = "";
  return {
    push(line: string): void {
      // Lines that do not start with "{" are noise from a wrapper script (mise, npm). A "{" line is read strictly,
      // so a tool event can never hide behind noise.
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let event: unknown;
      try {
        event = JSON.parse(trimmed);
      } catch {
        throw codexError("invalid_output", { reason: "stream" });
      }
      if (!isObject(event)) throw codexError("invalid_output", { reason: "stream" });
      const type = event.type;
      if (typeof type !== "string") return;
      if (type.startsWith("item.")) {
        const item = isObject(event.item) ? event.item : {};
        if (typeof item.type !== "string" || !ALLOWED_ITEM_TYPES.has(item.type)) throw codexError("unsafe_output");
        if (type === "item.completed" && item.type === "agent_message" && typeof item.text === "string") text = item.text;
      } else if (type === "turn.completed") {
        const u = isObject(event.usage) ? event.usage : {};
        usage =
          typeof u.input_tokens === "number" && typeof u.output_tokens === "number"
            ? { inputTokens: u.input_tokens, outputTokens: u.output_tokens }
            : null;
      } else if (type === "turn.failed") {
        throw classifyFailure(messageOf(event.error) || pendingError);
      } else if (type === "error") {
        pendingError = messageOf(event);
      }
    },
    // The remembered top-level error, for a nonzero exit that had no turn.failed event.
    failureText: () => pendingError,
    finish(): CodexResult {
      if (text === null) {
        if (pendingError) throw classifyFailure(pendingError);
        throw codexError("invalid_output", { reason: "no_answer" });
      }
      return { text, usage };
    },
  };
}

function messageOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (isObject(v) && typeof v.message === "string") return v.message;
  return "";
}
