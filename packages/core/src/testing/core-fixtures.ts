import { definePlugin, type PluginManifest, type PluginModule, type ReadonlyFs } from "@second-brain/plugin-sdk";
import type { CoreDeps } from "../create-core";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { AtomRow, CardRow, ChunkRow, MessageRow, ProjectRow, SessionRow, UsageRow } from "../rows";
import { createFakeConnector, type FakeConnector } from "./fake-connector";
import { createFakeProvider, type FakeProvider } from "./fake-provider";

// Shared fixtures for core tests: a fake source, a fake provider, and row builders.
const NOW = new Date("2026-11-11T10:00:00.000Z");
export const NOW_ISO = NOW.toISOString();
export const KEY = "sk-DEMO-not-a-real-key-0000";
export const SETTINGS = { baseUrl: "https://llm.example", model: "demo-model", timeoutMs: 30_000, maxInputChars: 2000, tokenLimit: null, tariff: null };
const fs: ReadonlyFs = { list: async () => [], stat: async () => null, readText: async () => "" };

export function manifest(id: string, capability: PluginManifest["capabilities"][number]): PluginManifest {
  return {
    id,
    name: `Plugin ${id}`,
    version: "1.0.0",
    apiVersionRange: "^1.0.0",
    description: "",
    author: "demo",
    license: "MIT",
    capabilities: [capability],
    entries: {},
  };
}

export function setup(o: { repo?: Repository; connector?: FakeConnector; provider?: FakeProvider; extraProviders?: PluginModule[] } = {}) {
  const repo = o.repo ?? createMemoryRepository();
  const connector = o.connector ?? createFakeConnector();
  const provider = o.provider ?? createFakeProvider();
  let key: string | null = null;
  const bundled: PluginModule[] = [
    definePlugin({ manifest: manifest("conn.fake", "connector"), connector }),
    definePlugin({ manifest: manifest("llm.fake", "llm-provider"), llmProvider: provider }),
    ...(o.extraProviders ?? []),
  ];
  const deps: CoreDeps = {
    repo,
    fs,
    fetch,
    now: () => NOW,
    platform: "linux",
    bundled,
    installCandidates: [],
    secrets: {
      get: () => key,
      set: (v) => {
        key = v;
      },
      storage: "memory",
    },
  };
  return { repo, connector, provider, deps };
}

export function project(id: string, path: string, sourceId: string): ProjectRow {
  return {
    id,
    displayName: path,
    canonicalPath: path,
    mappings: [{ sourceId, projectPath: path }],
    selected: false,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: true,
    createdAt: NOW_ISO,
  };
}

export function session(id: string, projectId: string): SessionRow {
  return {
    id,
    sourceId: "src1",
    projectId,
    externalId: `ext-${id}`,
    locator: `loc-${id}`,
    title: null,
    cursor: null,
    lastActivityAt: NOW_ISO,
    missingAt: null,
    issue: null,
    processedThroughOrder: -1,
    sizeBytes: 1,
  };
}

export function message(id: string, sessionId: string, order: number, text: string, o: Partial<MessageRow> = {}): MessageRow {
  return {
    id,
    sessionId,
    externalMessageId: `ext-${id}`,
    revision: 1,
    current: true,
    role: "user",
    order,
    maskedText: text,
    hash: "h",
    eventAt: NOW_ISO,
    importedAt: NOW_ISO,
    ...o,
  };
}

export function chunk(id: string, sessionId: string, messageIds: string[]): ChunkRow {
  return {
    id,
    sessionId,
    refs: messageIds.map((messageId) => ({ messageId, start: 0, end: 5 })),
    inputHash: "h",
    chunkingVersion: "v1",
    generation: 1,
  };
}

export function card(id: string, chunkId: string, title: string): CardRow {
  return {
    id,
    projectId: "p1",
    sessionId: "s1",
    chunkId,
    title,
    summary: "summary",
    keywords: [],
    searchQuestions: [],
    revision: 1,
    status: "ready",
    schemaVersion: 1,
    processorVersion: "1.0.0",
    promptVersion: "card-v1",
    modelId: "demo-model",
    inputHash: "h",
    createdAt: NOW_ISO,
  };
}

export function atom(id: string, cardId: string, o: Partial<AtomRow> = {}): AtomRow {
  return { id, cardId, type: "decision", text: id, evidenceRefs: ["m1"], supersedesAtomId: null, confirmationStatus: null, ...o };
}

export function usage(id: string, inputTokens: number, outputTokens: number, cost: UsageRow["cost"]): UsageRow {
  return { id, jobId: "j", providerId: "llm.fake", model: "demo-model", inputTokens, outputTokens, cost, priceSource: null, at: NOW_ISO };
}

// Answers every card request with one card that cites all message ids found in the prompt (AI-02).
export function citingProvider(title: string): FakeProvider {
  const provider: FakeProvider = {
    calls: 0,
    async testConnection() {},
    async generate(_ctx, _cfg, req) {
      provider.calls += 1;
      const refs = [...req.user.matchAll(/\[m:([^\]]+)\]/g)].map((m) => m[1]!);
      const output = {
        cards: [{ title, summary: "Summary", keywords: ["demo"], searchQuestions: [], atoms: [{ type: "decision", text: "Use the zebrafish tank", refs }] }],
      };
      return { output, usage: { inputTokens: 100, outputTokens: 50 } };
    },
  };
  return provider;
}
