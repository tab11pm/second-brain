import type {
  JobState,
  Money,
  PluginDto,
  PluginManifest,
  SerializedError,
  SourceDiagnostic,
  SourceIssue,
  SourceMessage,
} from "@second-brain/plugin-sdk";

// Plain structured-clone-able data. All ids are crypto.randomUUID(); dates are ISO UTC strings, unknown = null.

export interface ProjectRow {
  id: string;
  displayName: string;
  canonicalPath: string | null;
  mappings: { sourceId: string; projectPath: string }[];
  selected: boolean;
  importFrom: string | null;
  exclusions: string[];
  recommendation: {
    reason: "recent_activity";
    sourceId: string;
    lastActivityAt: string | null;
    sizeBytes: number;
  } | null;
  isNew: boolean;
  createdAt: string;
}

export interface SourceRow {
  id: string;
  pluginId: string;
  name: string;
  root: string;
  parserVersion: string;
  diagnostic: SourceDiagnostic | null;
  lastSuccessAt: string | null;
}

export interface SessionRow {
  id: string;
  sourceId: string;
  projectId: string;
  externalId: string;
  locator: string;
  title: string | null;
  cursor: string | null;
  lastActivityAt: string | null;
  missingAt: string | null;
  issue: SourceIssue | null;
  processedThroughOrder: number;
  sizeBytes: number;
  // What the source looked like at discovery (see stampOf). Missing on rows from before the field existed.
  stamp?: string;
  // The stamp current when the last import of this session started; set only when that import finished (ING-01).
  importedStamp?: string | null;
}

export interface MessageRow {
  id: string;
  sessionId: string;
  externalMessageId: string;
  revision: number;
  current: boolean;
  role: SourceMessage["role"];
  order: number;
  maskedText: string;
  hash: string;
  eventAt: string | null;
  importedAt: string;
}

export interface ChunkRow {
  id: string;
  sessionId: string;
  refs: { messageId: string; start: number; end: number }[];
  inputHash: string;
  chunkingVersion: string;
  generation: number;
}

export interface CardRow {
  id: string;
  projectId: string;
  sessionId: string;
  chunkId: string;
  title: string;
  summary: string;
  keywords: string[];
  searchQuestions: string[];
  revision: number;
  status: "ready" | "pending" | "failed";
  schemaVersion: 1;
  processorVersion: string;
  promptVersion: string;
  modelId: string;
  inputHash: string;
  createdAt: string;
}

export interface AtomRow {
  id: string;
  cardId: string;
  type: "fact" | "decision" | "problem" | "solution" | "constraint";
  text: string;
  evidenceRefs: string[]; // message ids
  supersedesAtomId: string | null;
  confirmationStatus: "suggested" | "confirmed" | null;
}

export interface JobRow {
  id: string;
  type: "import" | "card";
  deduplicationKey: string;
  payload: Record<string, string>;
  state: JobState;
  attempts: number;
  nextAttemptAt: string | null;
  leaseUntil: string | null;
  blockedReason: "provider_not_configured" | "budget_exhausted" | "quota_exhausted" | null;
  error: SerializedError | null;
  projectId: string;
  createdAt: string;
  updatedAt: string;
}

export interface PluginRow {
  id: string; // manifest id
  manifest: PluginManifest;
  state: PluginDto["state"];
  error: SerializedError | null;
  builtIn: boolean;
  installedAt: string;
}

export interface PluginDataRow {
  id: string; // `${pluginId}:${key}`
  pluginId: string;
  key: string;
  schemaVersion: number;
  value: unknown;
}

export interface TombstoneRow {
  id: string;
  scope: "session";
  sourceId: string;
  externalId: string;
  reason: string;
  createdAt: string;
}

export interface UsageRow {
  id: string;
  jobId: string;
  providerId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cost: Money | null;
  priceSource: "tariff" | null;
  at: string;
}

// Known ids: "provider" (provider settings without the key), "queue" ({ paused: boolean }).
export interface SettingRow {
  id: string;
  value: unknown;
}

export interface Stores {
  projects: ProjectRow;
  sources: SourceRow;
  sessions: SessionRow;
  messages: MessageRow;
  chunks: ChunkRow;
  cards: CardRow;
  atoms: AtomRow;
  jobs: JobRow;
  plugins: PluginRow;
  pluginData: PluginDataRow;
  tombstones: TombstoneRow;
  usage: UsageRow;
  settings: SettingRow;
}

export type StoreName = keyof Stores;

export const STORE_NAMES: readonly StoreName[] = [
  "projects",
  "sources",
  "sessions",
  "messages",
  "chunks",
  "cards",
  "atoms",
  "jobs",
  "plugins",
  "pluginData",
  "tombstones",
  "usage",
  "settings",
];
