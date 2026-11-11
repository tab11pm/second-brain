import type { McpToolName } from "@second-brain/core";

export interface ToolField {
  name: string;
  numeric: boolean;
  min?: number;
  max?: number;
}

// Names and bounds follow the core argument schemas (MCP-01). Empty fields are left out of the call.
export const TOOL_FIELDS: Record<McpToolName, ToolField[]> = {
  search: [
    { name: "query", numeric: false },
    { name: "limit", numeric: true, min: 1, max: 10 },
  ],
  get_record: [{ name: "id", numeric: false }],
  get_source_excerpt: [
    { name: "messageId", numeric: false },
    { name: "before", numeric: true, min: 0, max: 5 },
    { name: "after", numeric: true, min: 0, max: 5 },
  ],
  list_projects: [{ name: "limit", numeric: true, min: 1, max: 10 }],
  get_project: [{ name: "id", numeric: false }],
  get_status: [],
};

export function buildArgs(fields: ToolField[], values: Record<string, string>): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (v === undefined || v === "") continue;
    args[f.name] = f.numeric ? Number(v) : v;
  }
  return args;
}
