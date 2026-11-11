import { describe, expect, test, vi } from "vitest";
import { SbError, type CoreClient, type ProjectDto, type SearchHit, type SearchQuery } from "@second-brain/plugin-sdk";
import { MCP_LIMITS, MCP_TOOLS, callMcpTool, mcpClientConfig, type McpToolName } from "./tools";

// Only the methods the tools call; the MCP layer is tested without createCore.
function fake(methods: Record<string, unknown>): CoreClient {
  return methods as unknown as CoreClient;
}

function hit(i: number): SearchHit {
  return {
    id: `h${i}`,
    kind: "message",
    title: `T${i}`,
    snippet: "s",
    highlights: [],
    sourceId: "src1",
    projectId: "p1",
    eventAt: null,
    aiGenerated: false,
    superseded: false,
  };
}

describe("MCP tools", () => {
  test("search result is bounded and has provenance", async () => {
    const hits = Array.from({ length: 25 }, (_, i) => hit(i));
    const search = vi.fn(async (q: SearchQuery) => ({
      items: hits.slice(0, q.limit),
      total: 25,
      cursor: "10",
      hasMore: true,
    }));

    const r = await callMcpTool(fake({ search }), "search", { query: "zebra" });

    expect(r.schemaVersion).toBe(1);
    expect(r.items).toHaveLength(MCP_LIMITS.maxItems);
    expect(r.provenance).toHaveLength(MCP_LIMITS.maxItems);
    expect(r.provenance[0]).toEqual({ recordId: "h0", projectId: "p1", sourceId: "src1", eventAt: null });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ text: "zebra", limit: MCP_LIMITS.maxItems }));
    expect(r).toMatchObject({ cursor: "10", hasMore: true });
  });

  test("cursor pages through results", async () => {
    const hits = Array.from({ length: 12 }, (_, i) => hit(i));
    const search = vi.fn(async (q: SearchQuery) => {
      const start = Number(q.cursor ?? 0);
      const end = start + (q.limit ?? 10);
      return { items: hits.slice(start, end), total: 12, cursor: end < 12 ? String(end) : null, hasMore: end < 12 };
    });
    const client = fake({ search });

    const first = await callMcpTool(client, "search", { query: "x" });
    expect(first).toMatchObject({ cursor: "10", hasMore: true });

    const second = await callMcpTool(client, "search", { query: "x", cursor: String(first.cursor) });
    expect(second.items.map((i) => (i as SearchHit).id)).toEqual(["h10", "h11"]);
    expect(second).toMatchObject({ cursor: null, hasMore: false });
  });

  test("long text is truncated", async () => {
    const record = {
      kind: "card",
      id: "k1",
      projectId: "p1",
      sourceId: "src1",
      eventAt: null,
      summary: "x".repeat(5000),
      atoms: [{ id: "a1", text: "y".repeat(5000) }],
    };

    const r = await callMcpTool(fake({ getRecord: async () => record }), "get_record", { id: "k1" });

    expect(r.items[0]).toMatchObject({
      summary: "x".repeat(MCP_LIMITS.maxTextChars),
      truncated: true,
      atoms: [{ id: "a1", text: "y".repeat(MCP_LIMITS.maxTextChars), truncated: true }],
    });
  });

  test("unknown args rejected", async () => {
    const search = vi.fn();
    const client = fake({ search });

    await expect(callMcpTool(client, "search", { query: "x", bogus: true })).rejects.toMatchObject({
      code: "invalid_arguments",
      retryable: false,
    });
    await expect(callMcpTool(client, "search", { query: "x", limit: 11 })).rejects.toBeInstanceOf(SbError);
    expect(search).not.toHaveBeenCalled();
  });

  test("null client gives core_unavailable", async () => {
    await expect(callMcpTool(null, "get_status", {})).rejects.toMatchObject({
      code: "core_unavailable",
      message: "Second Brain не запущен. Откройте приложение и повторите запрос.",
    });
  });

  test("unknown tool name is rejected", async () => {
    await expect(callMcpTool(fake({}), "delete_record" as McpToolName, {})).rejects.toMatchObject({
      code: "unknown_tool",
    });
  });

  test("tool list has no write tools", () => {
    expect([...MCP_TOOLS]).toEqual([
      "search",
      "get_record",
      "get_source_excerpt",
      "list_projects",
      "get_project",
      "get_status",
    ]);
  });

  test("list_projects pages by offset cursor and omits sessions", async () => {
    const projects = Array.from({ length: 12 }, (_, i) => project(i));
    const client = fake({ listProjects: async () => projects });

    const first = await callMcpTool(client, "list_projects", {});
    expect(first).toMatchObject({ cursor: "10", hasMore: true });
    expect(first.items[0]).toEqual({
      id: "p0",
      displayName: "P0",
      canonicalPath: null,
      selected: true,
      sources: [],
    });

    const second = await callMcpTool(client, "list_projects", { cursor: "10" });
    expect(second.items).toHaveLength(2);
    expect(second).toMatchObject({ cursor: null, hasMore: false });
  });

  test("mcpClientConfig is the exact JSON for the bridge", () => {
    expect(mcpClientConfig()).toBe(
      '{\n  "mcpServers": {\n    "second-brain": {\n      "command": "second-brain-mcp",\n      "args": []\n    }\n  }\n}',
    );
  });
});

function project(i: number): ProjectDto {
  return {
    id: `p${i}`,
    displayName: `P${i}`,
    canonicalPath: null,
    sources: [],
    selected: true,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: false,
    sessions: [],
  };
}
