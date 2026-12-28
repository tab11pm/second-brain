import type { checkCompatibility } from "./compat";
import type { ModelOption, SourceDiagnostic, SourceIssue, SourceMessage } from "./capabilities";
import type { SerializedError } from "./errors";
import type { CoreEvent } from "./events";
import type { Capability, PluginManifest } from "./manifest";

export type JobState = "queued" | "running" | "succeeded" | "retry_wait" | "failed" | "cancelled";

export interface Money {
  amount: number;
  currency: string;
}

export interface CoreStatus {
  paused: boolean;
  providerConfigured: boolean;
  jobCounts: Record<JobState, number>;
  // The same counts per job type (the menu's stage bars read them without listing the jobs).
  jobCountsByType: Record<JobDto["type"], Record<JobState, number>>;
  blockedCount: number;
  lastImportAt: string | null;
  lastErrors: { jobId: string; code: string; message: string; at: string }[];
  counts: { projects: number; sessions: number; messages: number; cards: number };
}

export interface SourceDto {
  id: string;
  pluginId: string;
  name: string;
  root: string;
  parserVersion: string;
  diagnostic: SourceDiagnostic;
  sessionCount: number;
  issues: SourceIssue[];
  lastSuccessAt: string | null;
}

export interface ProjectSelection {
  selected: boolean;
  importFrom: string | null; // null = вся история
  exclusions: string[]; // session externalIds
}

export interface ProjectDto {
  id: string;
  displayName: string;
  canonicalPath: string | null;
  sources: { sourceId: string; sessionCount: number }[];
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
  sessions: {
    id: string;
    externalId: string;
    title: string | null;
    lastActivityAt: string | null;
    sourceId: string;
    missing: boolean;
    issue: SourceIssue | null;
  }[];
}

export interface ImportEstimate {
  sessions: number;
  messages: number;
  approxTokens: number;
  approxCost: Money | null;
}

export interface JobDto {
  id: string;
  type: "import" | "card";
  state: JobState;
  attempts: number;
  nextAttemptAt: string | null;
  blockedReason: "provider_not_configured" | "budget_exhausted" | "quota_exhausted" | null;
  error: SerializedError | null;
  projectId: string;
  createdAt: string;
  updatedAt: string;
}

export interface SearchQuery {
  text: string;
  projectIds?: string[];
  sourceIds?: string[];
  kinds?: ("card" | "message")[];
  from?: string;
  to?: string;
  actuality?: "current" | "superseded" | "all";
  preferFresh?: boolean;
  cursor?: string;
  limit?: number;
}

export interface SearchHit {
  id: string;
  kind: "card" | "message";
  title: string;
  snippet: string;
  highlights: [number, number][];
  sourceId: string;
  projectId: string;
  eventAt: string | null;
  aiGenerated: boolean;
  superseded: boolean;
}

export interface SearchPage {
  items: SearchHit[];
  total: number;
  cursor: string | null;
  hasMore: boolean;
}

export type AtomType = AtomDto["type"];

export interface RecentQuery {
  since?: string;
  types?: AtomType[];
  cursor?: string;
  limit?: number; // 1..50, default 20
}

export interface RecentCardDto {
  id: string;
  title: string;
  projectId: string;
  sourceId: string;
  eventAt: string | null;
  superseded: boolean;
  atoms: { id: string; type: AtomType; text: string }[];
}

export interface RecentPage {
  items: RecentCardDto[]; // newest first by eventAt, then by id
  total: number;
  counts: Record<AtomType, number>; // atoms of the cards in the period `since`, ignoring `types`
  cursor: string | null;
  hasMore: boolean;
}

export interface ReplacementDto {
  atomId: string;
  cardId: string;
  projectId: string;
  before: { text: string; eventAt: string | null };
  after: { text: string; eventAt: string | null };
}

export interface EvidenceRefDto {
  messageId: string;
  sessionId: string;
  eventAt: string | null;
}

export interface AtomDto {
  id: string;
  type: "fact" | "decision" | "problem" | "solution" | "constraint";
  text: string;
  evidence: EvidenceRefDto[];
  supersedesAtomId: string | null;
  confirmationStatus: "suggested" | "confirmed" | null;
}

export type RecordDto =
  | {
      kind: "card";
      id: string;
      title: string;
      summary: string;
      keywords: string[];
      searchQuestions: string[];
      atoms: AtomDto[];
      projectId: string;
      sessionId: string;
      sourceId: string;
      eventAt: string | null;
      superseded: boolean;
      aiGenerated: true;
      processorVersion: string;
      promptVersion: string;
      modelId: string;
      createdAt: string;
    }
  | {
      kind: "message";
      id: string;
      sessionId: string;
      projectId: string;
      sourceId: string;
      role: SourceMessage["role"];
      text: string;
      eventAt: string | null;
      revision: number;
      aiGenerated: false;
    };

export interface ExcerptDto {
  targetMessageId: string;
  sessionId: string;
  projectId: string;
  sourceId: string;
  messages: {
    id: string;
    role: SourceMessage["role"];
    order: number;
    text: string;
    eventAt: string | null;
    isTarget: boolean;
  }[];
}

export interface Tariff {
  inputPer1M: number;
  outputPer1M: number;
  currency: string;
}

export interface ProviderSettingsInput {
  pluginId?: string; // omitted = the active provider
  baseUrl: string;
  model: string;
  executablePath?: string;
  apiKey?: string; // omitted = keep the in-memory key
  timeoutMs: number;
  maxInputChars: number;
  parallelRequests?: number; // omitted = the default
  tokenLimit: number | null;
  tariff: Tariff | null;
}

export interface ProviderOptionDto {
  id: string;
  name: string;
  auth: "api-key" | "none";
  hasKey: boolean;
  settings: {
    baseUrl: string;
    model: string;
    executablePath: string;
    timeoutMs: number;
    maxInputChars: number;
    parallelRequests: number;
    tokenLimit: number | null;
    tariff: Tariff | null;
  };
  executable: string; // "" when the provider runs no local program
}

// Never contains the key.
export interface ProviderSettingsDto {
  pluginId: string;
  baseUrl: string;
  model: string;
  executablePath: string;
  hasKey: boolean;
  // Where the key is kept: the OS keyring, or only in memory until the app exits.
  keyStorage: "system" | "memory";
  timeoutMs: number;
  maxInputChars: number;
  parallelRequests: number;
  tokenLimit: number | null;
  tariff: Tariff | null;
  configured: boolean;
  providers: ProviderOptionDto[];
}

export interface UsageSummary {
  inputTokens: number;
  outputTokens: number;
  cost: Money | null;
}

export interface PluginDto {
  id: string;
  name: string;
  version: string;
  apiVersionRange: string;
  capabilities: Capability[];
  state: "installed" | "disabled" | "enabling" | "enabled" | "error" | "missing";
  error: SerializedError | null;
  builtIn: boolean;
  description: string;
  author: string;
  license: string;
  navLabel: string | null;
}

export interface InstallCandidateDto {
  id: string; // candidateId = manifest id
  manifest: PluginManifest;
  compatibility: ReturnType<typeof checkCompatibility>;
  installed: boolean;
}

export interface TombstoneDto {
  id: string;
  scope: "session";
  sourceId: string;
  externalId: string;
  reason: string;
  createdAt: string;
}

export interface FileDto {
  filename: string;
  mime: string;
  content: string;
}

export interface CoreClient {
  getStatus(): Promise<CoreStatus>;
  listSources(): Promise<SourceDto[]>;
  setSourceRoot(sourceId: string, root: string): Promise<void>;
  listProjects(): Promise<ProjectDto[]>;
  getProject(id: string): Promise<ProjectDto>;
  updateProjectSelection(id: string, sel: ProjectSelection): Promise<void>;
  mergeProjects(targetId: string, otherId: string): Promise<void>;
  estimateImport(): Promise<ImportEstimate>;
  runSync(opts?: { sourceId?: string; rescan?: boolean }): Promise<void>;
  listJobs(f?: { state?: JobState[] }): Promise<JobDto[]>;
  pauseQueue(): Promise<void>;
  resumeQueue(): Promise<void>;
  cancelQueued(): Promise<void>;
  cancelRunning(): Promise<void>;
  retryFailed(): Promise<void>;
  search(q: SearchQuery): Promise<SearchPage>;
  listRecentCards(q: RecentQuery): Promise<RecentPage>;
  listReplacements(): Promise<ReplacementDto[]>; // only confirmationStatus "suggested", newest first, at most 20
  getRecord(id: string): Promise<RecordDto>;
  getSourceExcerpt(messageId: string, ctx?: { before?: number; after?: number }): Promise<ExcerptDto>;
  confirmSupersedes(atomId: string): Promise<void>;
  rebuildCards(scope: { projectId: string }): Promise<void>;
  getProviderSettings(): Promise<ProviderSettingsDto>;
  saveProviderSettings(s: ProviderSettingsInput): Promise<void>;
  testProvider(): Promise<{ ok: true } | { ok: false; error: SerializedError }>;
  // Models of a provider for the form's unsaved values. The stored key is sent only to the address it was saved for.
  listModels(q: {
    pluginId: string;
    baseUrl: string;
    apiKey?: string;
    executablePath?: string;
  }): Promise<{ ok: true; models: ModelOption[] } | { ok: false; error: SerializedError }>;
  getUsage(): Promise<UsageSummary>;
  listPlugins(): Promise<PluginDto[]>;
  listInstallCandidates(): Promise<InstallCandidateDto[]>;
  installPlugin(candidateId: string): Promise<PluginDto>;
  enablePlugin(id: string): Promise<void>;
  disablePlugin(id: string): Promise<void>;
  removePlugin(id: string, o: { deleteData: boolean }): Promise<void>;
  deleteSession(sessionId: string, o: { exclude: boolean }): Promise<void>;
  listTombstones(): Promise<TombstoneDto[]>;
  removeTombstone(id: string): Promise<void>;
  exportData(format: "json" | "markdown"): Promise<FileDto>;
  createBackup(): Promise<FileDto>;
  restoreBackup(content: string): Promise<{ safetyBackup: FileDto; missingPlugins: string[] }>;
  subscribe(listener: (e: CoreEvent) => void): () => void;
}
