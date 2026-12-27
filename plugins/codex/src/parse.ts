import type { SourceIssue, SourceMessage } from "@second-brain/plugin-sdk";
import { strings } from "./strings";

const PAGE_SIZE = 50;
const ROLES: readonly string[] = ["user", "assistant", "tool", "system"];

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

function isRole(value: unknown): value is SourceMessage["role"] {
  return typeof value === "string" && ROLES.includes(value);
}

function textContent(value: unknown): string {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.filter((part) => isRecord(part) && typeof part.text === "string")
    .map((part) => (part as { text: string }).text).join("\n");
}

export function parseCodexLine(line: string, order: number): LineResult {
  if (line.trim() === "") return { kind: "skip" };
  const obj = parseJson(line);
  if (obj === undefined) return { kind: "invalid_json" };
  if (!isRecord(obj)) return { kind: "skip" };
  if (obj.type === "response_item" && isRecord(obj.payload) && obj.payload.type === "message") {
    const payload = obj.payload;
    const role = payload.role;
    const content = Array.isArray(payload.content)
      ? payload.content.filter((part) => isRecord(part) && (part.type === "input_text" || part.type === "output_text") && typeof part.text === "string").map((part) => (part as { text: string }).text).join("\n")
      : "";
    if (typeof role !== "string" || !["user", "assistant", "system"].includes(role)) return { kind: "skip" };
    if (content.length === 0) return { kind: "skip" };
    return { kind: "message", message: { externalId: typeof payload.id === "string" ? payload.id : String(order), role: role as SourceMessage["role"], order, text: content, eventAt: typeof obj.timestamp === "string" ? obj.timestamp : null } };
  }
  if (obj.type === "response_item" && isRecord(obj.payload)) {
    const payload = obj.payload;
    if (payload.type === "function_call" || payload.type === "custom_tool_call") {
      const name = typeof payload.name === "string" ? payload.name : "tool";
      const input = typeof payload.arguments === "string" ? payload.arguments : typeof payload.input === "string" ? payload.input : "";
      return { kind: "message", message: { externalId: typeof payload.call_id === "string" ? payload.call_id : String(order), role: "tool", order, text: `${name}${input ? `: ${input}` : ""}`, eventAt: typeof obj.timestamp === "string" ? obj.timestamp : null, toolName: name } };
    }
    if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") {
      const name = typeof payload.name === "string" ? payload.name : "tool";
      const output = textContent(payload.output) || (typeof payload.output === "string" ? payload.output : JSON.stringify(payload.output ?? ""));
      return { kind: "message", message: { externalId: typeof payload.call_id === "string" ? `${payload.call_id}:output` : String(order), role: "tool", order, text: output, eventAt: typeof obj.timestamp === "string" ? obj.timestamp : null, toolName: name } };
    }
    return { kind: "skip" };
  }
  if (obj.type !== "message") return { kind: "skip" };
  const { id, role, content, timestamp } = obj;
  if (typeof id !== "string" || typeof content !== "string" || !isRole(role)) return { kind: "incomplete" };
  return {
    kind: "message",
    message: {
      externalId: id,
      role,
      order,
      text: content,
      eventAt: typeof timestamp === "string" ? timestamp : null,
    },
  };
}

export function parseCodexHead(line: string): SessionHead | null {
  const obj = parseJson(line);
  if (!isRecord(obj)) return null;
  if (obj.type === "session_meta") {
    const payload = isRecord(obj.payload) ? obj.payload : obj;
    const id = typeof payload.id === "string" ? payload.id : typeof obj.id === "string" ? obj.id : null;
    const cwd = typeof payload.cwd === "string" ? payload.cwd : typeof obj.cwd === "string" ? obj.cwd : null;
    if (!id || !cwd) return null;
    return { id, cwd, startedAt: typeof payload.timestamp === "string" ? payload.timestamp : typeof obj.started_at === "string" ? obj.started_at : null };
  }
  return null;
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
