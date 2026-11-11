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
    if (isRecord(part) && part.type === "text" && typeof part.text === "string") texts.push(part.text);
  }
  return texts.join("\n");
}

export function parseClaudeLine(line: string, order: number): LineResult {
  if (line.trim() === "") return { kind: "skip" };
  const obj = parseJson(line);
  if (obj === undefined) return { kind: "invalid_json" };
  if (!isRecord(obj) || (obj.type !== "user" && obj.type !== "assistant")) return { kind: "skip" };
  const text = isRecord(obj.message) ? contentText(obj.message.content) : null;
  if (typeof obj.uuid !== "string" || text === null) return { kind: "incomplete" };
  return {
    kind: "message",
    message: {
      externalId: obj.uuid,
      role: obj.type,
      order,
      text,
      eventAt: typeof obj.timestamp === "string" ? obj.timestamp : null,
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
