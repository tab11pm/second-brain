// The shape the preload exposes as window.sb. Types only: the renderer imports this.
import type { CoreEvent } from "@second-brain/plugin-sdk";
import type { McpResult, McpToolName } from "@second-brain/core";
import type { CallResult, CoreMethod, DatabaseFailureCode } from "./protocol";
import type { SnapshotResult } from "./protocol";

export type HostState = { state: "running"; safeMode?: boolean } | { state: "stopped"; code: number | null; database?: { code: DatabaseFailureCode; path: string } };
export type CloseAction = "background" | "quit";
export type SnapshotOperation =
  | { ok: true; result: SnapshotResult }
  | { canceled: true }
  | { ok: false; code: string; message: string };
export type PluginInspection = {
  inspectionId: string;
  manifest: { id: string; name: string; version: string; description?: string; declaredAccess?: string[] };
  compatibility: "compatible" | "incompatible";
  issues: string[];
};
export type PluginOperation =
  | { ok: true; result: { id: string; name: string; version: string } }
  | { ok: false; code: string; message: string };

export interface SbBridge {
  core: {
    call(method: CoreMethod, args: unknown[]): Promise<CallResult>;
    onEvent(cb: (e: CoreEvent) => void): () => void;
    onHostState(cb: (s: HostState) => void): () => void;
    restartHost(mode?: "safe" | "normal"): Promise<void>;
  };
  shell: {
    getCloseAction(): Promise<CloseAction | null>;
    setCloseAction(a: CloseAction): Promise<void>;
    getMcpConfig?(): Promise<string>;
    callMcpTool?(name: McpToolName, args: Record<string, unknown>): Promise<McpResult>;
    saveBackup?(): Promise<SnapshotOperation>;
    restoreBackup?(): Promise<SnapshotOperation>;
    inspectPluginFolder?(): Promise<{ canceled: true } | ({ ok: true } & PluginInspection) | { ok: false; code: string; message: string }>;
    installPlugin?(inspectionId: string): Promise<PluginOperation>;
    getUiPluginEntry?(pluginId: string): Promise<UiPluginEntry | null>;
  };
}

export interface UiPluginEntry {
  id: string;
  navLabel: string;
  url: string;
  stylesUrl?: string;
}
