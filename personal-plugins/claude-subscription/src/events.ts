import { parseJsonAnswer, SbError } from "@second-brain/plugin-sdk";

export type CliErrorCode =
  | "cli_not_found"
  | "cli_not_logged_in"
  | "cli_api_key_login"
  | "cli_outdated"
  | "unsafe_output"
  | "quota_exceeded"
  | "timeout"
  | "provider_unavailable"
  | "invalid_output";

export interface CliResult {
  output: unknown;
  usage: { inputTokens: number; outputTokens: number } | null;
}

const RETRYABLE = new Set<string>(["quota_exceeded", "timeout", "provider_unavailable", "invalid_output"]);

// Fixed texts: the program's own words never reach the user or the logs.
const MESSAGES: Record<CliErrorCode, string> = {
  cli_not_found: "Программа не найдена. Установите её или укажите путь в настройках модели.",
  cli_not_logged_in: "Программа не вошла в аккаунт. Войдите в неё в терминале.",
  cli_api_key_login: "Программа вошла по API-ключу, а не по подписке. Войдите в аккаунт с подпиской.",
  cli_outdated: "Эта версия программы не подходит. Обновите её.",
  unsafe_output: "Модель попыталась выполнить действие вместо ответа. Запрос остановлен.",
  quota_exceeded: "Лимит подписки исчерпан.",
  timeout: "Программа не ответила за отведённое время.",
  provider_unavailable: "Программа временно недоступна.",
  invalid_output: "Программа вернула ответ, который не удалось разобрать.",
};

export function cliError(code: CliErrorCode, details?: Record<string, unknown>): SbError {
  return new SbError({ code, message: MESSAGES[code], retryable: RETRYABLE.has(code), details });
}

// The shared process runner reports Codex's codes; a user of this plugin must read only the neutral texts.
const RENAMED: Record<string, CliErrorCode> = {
  codex_not_found: "cli_not_found",
  codex_not_logged_in: "cli_not_logged_in",
  codex_api_key_login: "cli_api_key_login",
  codex_outdated: "cli_outdated",
};

export function neutralError(e: unknown): unknown {
  if (!(e instanceof SbError)) return e;
  const renamed = RENAMED[e.code] ?? e.code;
  return cliError(Object.hasOwn(MESSAGES, renamed) ? (renamed as CliErrorCode) : "provider_unavailable", e.details);
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

const QUOTA = /usage limit|session limit|weekly limit|limit reached|hit your .*limit/i;
const LOGIN = /not logged in|please run \/login/i;
const LOGIN_ERRORS = new Set(["authentication_failed", "oauth_org_not_allowed"]);

// Decides from the program's error name and text; the text is only read, never kept.
function classify(error: unknown, text: string): SbError {
  if (error === "rate_limit" || QUOTA.test(text)) return cliError("quota_exceeded");
  if ((typeof error === "string" && LOGIN_ERRORS.has(error)) || LOGIN.test(text)) return cliError("cli_not_logged_in");
  return cliError("provider_unavailable");
}

// A failed run that printed no events: its stderr says why.
export function failureFromStderr(stderr: string): SbError {
  return /unknown option/i.test(stderr) ? cliError("cli_outdated") : classify(undefined, stderr);
}

// The init event must show exactly what the run was started with: no tool but StructuredOutput, no MCP server,
// and the subscription as the only key source.
function checkInit(event: Json): void {
  const { tools, mcp_servers: servers, apiKeySource } = event;
  if (!Array.isArray(tools) || tools.some((t) => t !== "StructuredOutput")) throw cliError("unsafe_output");
  if (!Array.isArray(servers) || servers.length > 0) throw cliError("unsafe_output");
  if (apiKeySource !== "none") throw cliError("cli_api_key_login");
}

// Reads the `claude -p --output-format stream-json` lines one by one; the first problem throws.
export function createEventReader(): { push(line: string): void; finish(): CliResult } {
  let initialized = false;
  let result: { text: string; structured: unknown; usage: CliResult["usage"] } | null = null;
  return {
    push(line: string): void {
      // Lines that do not start with "{" are noise from a wrapper script (mise, npm).
      const trimmed = line.trim();
      if (!trimmed.startsWith("{")) return;
      let event: unknown;
      try {
        event = JSON.parse(trimmed);
      } catch {
        throw cliError("invalid_output", { reason: "stream" });
      }
      if (!isObject(event)) throw cliError("invalid_output", { reason: "stream" });
      if (event.type === "system") {
        if (event.subtype === "init") {
          checkInit(event);
          initialized = true;
        }
        return;
      }
      if (!initialized) throw cliError("unsafe_output");
      if (event.type === "assistant") {
        const message = isObject(event.message) ? event.message : {};
        const blocks: unknown[] = Array.isArray(message.content) ? message.content : [];
        const text = blocks
          .filter((b): b is Json => isObject(b) && b.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n");
        if (typeof event.error === "string") throw classify(event.error, text);
        for (const block of blocks) {
          if (isObject(block) && (block.type === "text" || block.type === "thinking")) continue;
          if (isObject(block) && block.type === "tool_use" && block.name === "StructuredOutput") continue;
          throw cliError("unsafe_output");
        }
      } else if (event.type === "result") {
        const text = typeof event.result === "string" ? event.result : "";
        // The model never matched the schema: not a provider problem, and the CLI reports no paths.
        if (event.subtype === "error_max_structured_output_retries") throw cliError("invalid_output", { reason: "schema", paths: [] });
        // is_error is checked first: a result can say "success" and still be an error.
        if (event.is_error === true) throw classify(undefined, text);
        const usage = isObject(event.usage) ? event.usage : null;
        result = {
          text,
          structured: event.structured_output,
          usage:
            usage && typeof usage.output_tokens === "number"
              ? {
                  inputTokens: num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens),
                  outputTokens: usage.output_tokens,
                }
              : null,
        };
      }
    },
    finish(): CliResult {
      if (result === null) throw cliError("invalid_output", { reason: "no_answer" });
      if (isObject(result.structured)) return { output: result.structured, usage: result.usage };
      if (result.text.trim() === "") throw cliError("invalid_output", { reason: "no_answer" });
      const parsed = parseJsonAnswer(result.text);
      if (parsed === undefined) throw cliError("invalid_output", { reason: "not_json" });
      return { output: parsed, usage: result.usage };
    },
  };
}
