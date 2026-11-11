import { SbError, type CoreClient, type ProjectDto, type RecordDto, type SearchHit } from "@second-brain/plugin-sdk";
import { z } from "zod";

export const MCP_TOOLS = ["search", "get_record", "get_source_excerpt", "list_projects", "get_project", "get_status"] as const;
export type McpToolName = (typeof MCP_TOOLS)[number];

export interface McpResult {
  schemaVersion: 1;
  items: unknown[];
  cursor: string | null;
  hasMore: boolean;
  provenance: { recordId: string; projectId: string; sourceId: string; eventAt: string | null }[];
}

export const MCP_LIMITS = { maxItems: 10, maxTextChars: 4000 };

type Provenance = McpResult["provenance"][number];
interface Page {
  items: unknown[];
  cursor: string | null;
  hasMore: boolean;
  provenance: Provenance[];
}

const limitArg = z.int().min(1).max(MCP_LIMITS.maxItems).optional();
const rangeArg = z.int().min(0).max(5).optional();

const SCHEMAS = {
  search: z
    .object({
      query: z.string(),
      projectIds: z.array(z.string()).optional(),
      sourceIds: z.array(z.string()).optional(),
      kinds: z.array(z.enum(["card", "message"])).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      actuality: z.enum(["current", "superseded", "all"]).optional(),
      preferFresh: z.boolean().optional(),
      cursor: z.string().optional(),
      limit: limitArg,
    })
    .strict(),
  get_record: z.object({ id: z.string() }).strict(),
  get_source_excerpt: z.object({ messageId: z.string(), before: rangeArg, after: rangeArg }).strict(),
  list_projects: z.object({ cursor: z.string().optional(), limit: limitArg }).strict(),
  get_project: z.object({ id: z.string() }).strict(),
  get_status: z.object({}).strict(),
};

// Read-only: every tool maps to a CoreClient read. No write methods are reachable from here (MCP-02, MCP-04).
export async function callMcpTool(client: CoreClient | null, name: McpToolName, args: Record<string, unknown>): Promise<McpResult> {
  if (client === null) {
    throw new SbError({
      code: "core_unavailable",
      message: "Second Brain не запущен. Откройте приложение и повторите запрос.",
      retryable: false,
    });
  }
  const page = await runTool(client, name, args);
  return {
    schemaVersion: 1,
    items: page.items.map(bound),
    cursor: page.cursor,
    hasMore: page.hasMore,
    provenance: page.provenance,
  };
}

async function runTool(client: CoreClient, name: McpToolName, args: unknown): Promise<Page> {
  switch (name) {
    case "search":
      return search(client, parse(SCHEMAS.search, args));
    case "get_record":
      return getRecord(client, parse(SCHEMAS.get_record, args));
    case "get_source_excerpt":
      return getSourceExcerpt(client, parse(SCHEMAS.get_source_excerpt, args));
    case "list_projects":
      return listProjects(client, parse(SCHEMAS.list_projects, args));
    case "get_project":
      return getProject(client, parse(SCHEMAS.get_project, args));
    case "get_status":
      parse(SCHEMAS.get_status, args);
      return getStatus(client);
    default:
      // Names arrive from the MCP bridge, so they are checked at runtime too.
      throw new SbError({ code: "unknown_tool", message: "Неизвестный инструмент.", retryable: false });
  }
}

function parse<T>(schema: z.ZodType<T>, args: unknown): T {
  const r = schema.safeParse(args);
  if (!r.success) {
    throw new SbError({
      code: "invalid_arguments",
      message: "Неверные аргументы инструмента.",
      retryable: false,
      details: { issues: r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    });
  }
  return r.data;
}

async function search(client: CoreClient, a: z.infer<typeof SCHEMAS.search>): Promise<Page> {
  const { query, limit = MCP_LIMITS.maxItems, ...filters } = a;
  const page = await client.search({ ...filters, text: query, limit });
  const hits = page.items.slice(0, MCP_LIMITS.maxItems);
  return { items: hits, cursor: page.cursor, hasMore: page.hasMore, provenance: hits.map(hitProvenance) };
}

async function getRecord(client: CoreClient, a: { id: string }): Promise<Page> {
  const record = await client.getRecord(a.id);
  return { items: [record], cursor: null, hasMore: false, provenance: [recordProvenance(record)] };
}

async function getSourceExcerpt(client: CoreClient, a: z.infer<typeof SCHEMAS.get_source_excerpt>): Promise<Page> {
  const excerpt = await client.getSourceExcerpt(a.messageId, { before: a.before, after: a.after });
  const provenance = excerpt.messages.map((m) => ({
    recordId: m.id,
    projectId: excerpt.projectId,
    sourceId: excerpt.sourceId,
    eventAt: m.eventAt,
  }));
  return { items: [excerpt], cursor: null, hasMore: false, provenance };
}

async function listProjects(client: CoreClient, a: z.infer<typeof SCHEMAS.list_projects>): Promise<Page> {
  const all = await client.listProjects();
  return offsetPage(all.map(projectView), a.cursor, a.limit ?? MCP_LIMITS.maxItems);
}

async function getProject(client: CoreClient, a: { id: string }): Promise<Page> {
  const project = await client.getProject(a.id);
  return { items: [projectView(project)], cursor: null, hasMore: false, provenance: [] };
}

async function getStatus(client: CoreClient): Promise<Page> {
  const status = await client.getStatus();
  return { items: [status], cursor: null, hasMore: false, provenance: [] };
}

// Projects have no paging in the core, so the cursor is a plain offset; a non-numeric cursor starts at 0.
function offsetPage<T>(all: T[], cursor: string | undefined, limit: number): Page {
  const offset = /^\d+$/.test(cursor ?? "") ? Number(cursor) : 0;
  const next = offset + limit;
  const hasMore = next < all.length;
  return { items: all.slice(offset, next), cursor: hasMore ? String(next) : null, hasMore, provenance: [] };
}

function projectView(p: ProjectDto) {
  return { id: p.id, displayName: p.displayName, canonicalPath: p.canonicalPath, selected: p.selected, sources: p.sources };
}

function hitProvenance(h: SearchHit): Provenance {
  return { recordId: h.id, projectId: h.projectId, sourceId: h.sourceId, eventAt: h.eventAt };
}

function recordProvenance(r: RecordDto): Provenance {
  return { recordId: r.id, projectId: r.projectId, sourceId: r.sourceId, eventAt: r.eventAt };
}

// Cuts long strings and marks the nearest enclosing object with truncated: true. Copies, never mutates.
function bound(v: unknown): unknown {
  return boundNode(v).value;
}

function boundNode(v: unknown): { value: unknown; cut: boolean } {
  if (typeof v === "string") {
    const cut = v.length > MCP_LIMITS.maxTextChars;
    return { value: cut ? v.slice(0, MCP_LIMITS.maxTextChars) : v, cut };
  }
  if (Array.isArray(v)) {
    const parts = v.map(boundNode);
    return { value: parts.map((p) => p.value), cut: parts.some((p) => p.cut) };
  }
  if (v !== null && typeof v === "object") {
    const out: Record<string, unknown> = {};
    let cut = false;
    for (const [k, child] of Object.entries(v)) {
      const b = boundNode(child);
      out[k] = b.value;
      cut ||= b.cut;
    }
    if (cut) out.truncated = true;
    return { value: out, cut: false };
  }
  return { value: v, cut: false };
}

export function mcpClientConfig(): string {
  return JSON.stringify({ mcpServers: { "second-brain": { command: "second-brain-mcp", args: [] } } }, null, 2);
}
