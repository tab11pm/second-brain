// Imported by the renderer and the sandboxed preload: types and constants only.
import type { CoreClient, CoreEvent, SerializedError } from "@second-brain/plugin-sdk";

export type CoreMethod = Exclude<keyof CoreClient, "subscribe">;

// Record over every method: a method missing from the CoreClient type breaks the build.
const ALL_METHODS: Record<CoreMethod, true> = {
  getStatus: true,
  listSources: true,
  setSourceRoot: true,
  listProjects: true,
  getProject: true,
  updateProjectSelection: true,
  mergeProjects: true,
  estimateImport: true,
  runSync: true,
  listJobs: true,
  pauseQueue: true,
  resumeQueue: true,
  cancelQueued: true,
  cancelRunning: true,
  retryFailed: true,
  search: true,
  listRecentCards: true,
  listReplacements: true,
  getRecord: true,
  getSourceExcerpt: true,
  confirmSupersedes: true,
  rebuildCards: true,
  getProviderSettings: true,
  saveProviderSettings: true,
  testProvider: true,
  listModels: true,
  getUsage: true,
  listPlugins: true,
  listInstallCandidates: true,
  installPlugin: true,
  enablePlugin: true,
  disablePlugin: true,
  removePlugin: true,
  deleteSession: true,
  listTombstones: true,
  removeTombstone: true,
  exportData: true,
  createBackup: true,
  restoreBackup: true,
};

export const CORE_METHODS = Object.keys(ALL_METHODS) as readonly CoreMethod[];

export type Request = { id: number; method: string; args: unknown[] };
export type CallResult = { ok: true; value: unknown } | { ok: false; error: SerializedError };
export type Response = { id: number } & CallResult;
export type EventMsg = { event: CoreEvent };

export type MainToHost =
  | { type: "init"; secret: string | null; keyStorage: "system" | "memory"; dataDir: string; safeMode?: boolean }
  | { type: "port" } // MessagePort arrives in ports[0]
  | { type: "snapshot"; requestId: number; action: "save" | "restore"; path: string }
  | { type: "plugin-inspect"; requestId: number; inspectionId: string; path: string }
  | { type: "plugin-install"; requestId: number; inspectionId: string }
  | { type: "stop" };
export type DatabaseFailureCode = "db_corrupt" | "db_schema_newer" | "db_backup_failed" | "db_open_failed";
export type SnapshotResult = { sizeBytes: number; createdAt: string } | { safetyPath: string; missingPlugins: string[] };
export type HostToMain =
  | { type: "ready"; safeMode: boolean }
  | { type: "secret"; value: string | null }
  | { type: "fatal"; code: DatabaseFailureCode }
  | { type: "snapshot-result"; requestId: number; ok: true; result: SnapshotResult }
  | { type: "snapshot-result"; requestId: number; ok: false; error: { code: string; message: string } }
  | { type: "plugin-inspect-result"; requestId: number; ok: true; result: { manifest: { id: string; name: string; version: string; description?: string; declaredAccess?: string[] }; compatibility: "compatible" | "incompatible"; issues: string[] } }
  | { type: "plugin-inspect-result"; requestId: number; ok: false; error: { code: string; message: string } }
  | { type: "plugin-install-result"; requestId: number; ok: true; result: { id: string; name: string; version: string } }
  | { type: "plugin-install-result"; requestId: number; ok: false; error: { code: string; message: string } };

export interface Wire {
  send(msg: unknown): void;
  onMessage(cb: (msg: unknown) => void): void;
  onClose(cb: () => void): void;
}

export const INVALID_REQUEST = "ipc.invalid_request";
export const HOST_UNAVAILABLE = "host.unavailable";
