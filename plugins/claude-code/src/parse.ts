import type { SourceIssue, SourceMessage } from "@second-brain/plugin-sdk";
import { strings } from "./strings";

const PAGE_SIZE = 50;

export type LineResult =
  | { kind: "message"; message: SourceMessage }
  | { kind: "skip" }
  | { kind: "invalid_json" }
  | { kind: "incomplete" };

export interface SessionHead {
  id: string;
  cwd: string;
  startedAt: string | null;
}

export interface PageResult {
  messages: SourceMessage[];
  issues: SourceIssue[];
  cursor: number;
  hasMore: boolean;
}

// undefined means the line is not JSON.
function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// String content is kept as is; array content contributes its text parts only.
function contentText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") texts.push(part.text);
    else if (part.type === "tool_use") texts.push(typeof part.input === "undefined" ? String(part.name ?? "tool") : JSON.stringify(part.input));
    else if (part.type === "tool_result") {
      const result = Array.isArray(part.content) ? contentText(part.content) : part.content;
      texts.push(typeof result === "string" ? result : JSON.stringify(result ?? ""));
    }
  }
  return texts.join("\n");
}

export function parseClaudeLine(line: string, order: number): LineResult {
  if (line.trim() === "") return { kind: "skip" };
  const obj = parseJson(line);
  if (obj === undefined) return { kind: "invalid_json" };
  if (!isRecord(obj) || (obj.type !== "user" && obj.type !== "assistant")) return { kind: "skip" };
  if (obj.isSidechain === true || obj.isMeta === true || obj.isCompactSummary === true) return { kind: "skip" };
  const content = isRecord(obj.message) ? obj.message.content : null;
  const text = contentText(content);
  if (typeof obj.uuid !== "string" || text === null) return { kind: "incomplete" };
  let role: SourceMessage["role"] = obj.type;
  let toolName: string | undefined;
  if (Array.isArray(content)) {
    const blocks = content.filter(isRecord);
    const tool = blocks.find((part) => part.type === "tool_use");
    const result = blocks.find((part) => part.type === "tool_result");
    if (tool || result) {
      role = "tool";
      const selected = tool ?? result!;
      toolName = typeof selected.name === "string" ? selected.name : undefined;
    }
  }
  if (!text.trim()) return { kind: "skip" };
  return {
    kind: "message",
    message: {
      externalId: obj.uuid,
      role,
      order,
      text,
      eventAt: typeof obj.timestamp === "string" ? obj.timestamp : null,
      ...(toolName ? { toolName } : {}),
    },
  };
}

export function parseClaudeHead(line: string): SessionHead | null {
  const obj = parseJson(line);
  if (!isRecord(obj)) return null;
  if (typeof obj.sessionId !== "string" || typeof obj.cwd !== "string") return null;
  return {
    id: obj.sessionId,
    cwd: obj.cwd,
    startedAt: typeof obj.timestamp === "string" ? obj.timestamp : null,
  };
}

// text is the file from offset base. Only newline-terminated lines are consumed; the cursor is the offset after the last consumed line.
export function parsePage(
  locator: string,
  text: string,
  base: number,
  parseLine: (line: string, order: number) => LineResult,
): PageResult {
  const end = text.lastIndexOf("\n") + 1;
  const messages: SourceMessage[] = [];
  const issues: SourceIssue[] = [];
  let pos = 0;
  while (pos < end) {
    // shortcut: a page ends at a message count, so trailing non-message lines are consumed by the next page. Upgrade if pages must align to lines.
    if (messages.length === PAGE_SIZE) return { messages, issues, cursor: base + pos, hasMore: true };
    const newline = text.indexOf("\n", pos);
    const order = base + pos;
    const result = parseLine(text.slice(pos, newline), order);
    pos = newline + 1;
    if (result.kind === "message") messages.push(result.message);
    else if (result.kind === "invalid_json") {
      issues.push({ kind: "unknown_format", locator, detail: strings.badLine(order) });
    } else if (result.kind === "incomplete") {
      issues.push({ kind: "incomplete_record", locator, detail: strings.incomplete(order) });
    }
  }
  return { messages, issues, cursor: base + pos, hasMore: false };
}
