// The shape the preload exposes as window.sb. Types only: the renderer imports this.
import type { CoreEvent } from "@second-brain/plugin-sdk";
import type { CallResult, CoreMethod } from "./protocol";

export type HostState = { state: "running" } | { state: "stopped"; code: number | null };
export type CloseAction = "background" | "quit";

export interface SbBridge {
  core: {
    call(method: CoreMethod, args: unknown[]): Promise<CallResult>;
    onEvent(cb: (e: CoreEvent) => void): () => void;
    onHostState(cb: (s: HostState) => void): () => void;
    restartHost(): Promise<void>;
  };
  shell: {
    getCloseAction(): Promise<CloseAction | null>;
    setCloseAction(a: CloseAction): Promise<void>;
  };
}
