import {
  SbError,
  type ConnectorCapability,
  type DiscoveredSession,
  type PluginContext,
  type SourceDiagnostic,
  type SourceIssue,
  type SourceMessage,
} from "@second-brain/plugin-sdk";

export interface FakeSessionData {
  messages: SourceMessage[];
  issues?: SourceIssue[];
}

export interface FakeConnector extends ConnectorCapability {
  /** Returned by discover; tests change it to simulate sessions appearing or disappearing. */
  sessions: DiscoveredSession[];
  /** Keyed by locator; tests change it to simulate new or edited messages. */
  data: Record<string, FakeSessionData>;
  diagnostic: SourceDiagnostic;
  discoverCalls: number;
  readCalls: number;
}

// The cursor is the offset of the next message, as a string.
export function createFakeConnector(
  o: {
    sessions?: DiscoveredSession[];
    data?: Record<string, FakeSessionData>;
    pageSize?: number;
    diagnostic?: SourceDiagnostic;
  } = {},
): FakeConnector {
  const pageSize = o.pageSize ?? 100;
  const conn: FakeConnector = {
    parserVersion: "fake-1",
    formats: ["fake"],
    defaultRoots: () => ["/fake"],
    sessions: o.sessions ?? [],
    data: o.data ?? {},
    diagnostic: o.diagnostic ?? { status: "ok", message: "ok", expected: "fake" },
    discoverCalls: 0,
    readCalls: 0,
    async discover() {
      conn.discoverCalls += 1;
      return structuredClone(conn.sessions);
    },
    async readChanges(_ctx, req) {
      conn.readCalls += 1;
      const entry = conn.data[req.locator];
      if (!entry) throw new SbError({ code: "not_found", message: "not_found", retryable: false });
      const start = req.cursor === null ? 0 : Number(req.cursor);
      const messages = entry.messages.slice(start, start + pageSize);
      const next = start + messages.length;
      return {
        messages: structuredClone(messages),
        cursor: String(next),
        hasMore: next < entry.messages.length,
        issues: start === 0 ? (entry.issues ?? []) : [],
      };
    },
    async diagnose() {
      return conn.diagnostic;
    },
  };
  return conn;
}

// A context for tests: filesystem and network calls fail loudly, storage is in memory.
export function fakeContext(now: Date = new Date("2026-11-11T00:00:00.000Z")): PluginContext {
  const kv = new Map<string, unknown>();
  const unavailable = (): never => {
    throw new Error("not available in fake context");
  };
  return {
    pluginId: "fake",
    fs: { list: unavailable, stat: unavailable, readText: unavailable },
    fetch: unavailable,
    now: () => new Date(now),
    logger: { info() {}, warn() {}, error() {} },
    storage: {
      async get(key) {
        return kv.get(key);
      },
      async set(key, value) {
        kv.set(key, value);
      },
    },
  };
}
