export const MCP_TOOLS = ["search", "get_record", "get_source_excerpt", "list_projects", "get_project", "get_status"] as const;
export type McpToolName = (typeof MCP_TOOLS)[number];
