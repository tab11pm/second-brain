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
  getRecord: true,
  getSourceExcerpt: true,
  confirmSupersedes: true,
  rebuildCards: true,
  getProviderSettings: true,
  saveProviderSettings: true,
  testProvider: true,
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
  | { type: "init"; secret: string | null; keyStorage: "system" | "memory" }
  | { type: "port" } // MessagePort arrives in ports[0]
  | { type: "stop" };
export type HostToMain = { type: "ready" } | { type: "secret"; value: string | null };

export interface Wire {
  send(msg: unknown): void;
  onMessage(cb: (msg: unknown) => void): void;
  onClose(cb: () => void): void;
}

export const INVALID_REQUEST = "ipc.invalid_request";
export const HOST_UNAVAILABLE = "host.unavailable";
