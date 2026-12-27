import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { SbBridge } from "@second-brain/core-host/bridge";
import type { CoreClient, CoreEvent, PluginModule } from "@second-brain/plugin-sdk";
import type { BootResult } from "../demo/boot";
import type { Simulator } from "../demo/simulator";
import { qk } from "./queries";

// Type-only: the demo's MCP boot shape. Services that the demo alone provides are null outside it.
export type McpBoot = Extract<BootResult, { status: "ready" }>["mcp"];

export interface AppBoot {
  core: CoreClient;
  simulator: Simulator | null;
  uiPlugins: PluginModule[];
  mcp: McpBoot | null;
  shell: SbBridge | null;
  // Problems found while booting (e.g. a plugin UI that failed to load); the shell shows them under the title bar.
  notices?: string[];
}

interface CoreContextValue {
  core: CoreClient;
  simulator: Simulator | null;
  uiPlugins: PluginModule[];
  mcp: McpBoot | null;
  shell: SbBridge | null;
  notices: string[];
}

const CoreContext = createContext<CoreContextValue | null>(null);

// Query keys that a core event makes stale.
const STALE: Record<CoreEvent["type"], (readonly unknown[])[]> = {
  "job.changed": [qk.status, qk.jobs],
  "card.updated": [["search"], ["record"], ["excerpt"]],
  "record.changed": [["search"], ["record"], ["excerpt"]],
  "plugin.stateChanged": [qk.plugins, qk.candidates],
  "source.statusChanged": [qk.sources, qk.projects, qk.status],
  "import.completed": [qk.sources, qk.projects, qk.status],
};

const REFRESH_WINDOW_MS = 1000;

// Coalesces refreshes per query key: the first event refreshes at once, the events of the next window
// are merged into one refresh at its end, and so on while events keep coming. The last event is never dropped.
function createRefresher(client: QueryClient) {
  const windows = new Map<string, { pending: boolean; timer: ReturnType<typeof setTimeout> | undefined }>();
  const refresh = (queryKey: readonly unknown[]) => void client.invalidateQueries({ queryKey });
  const request = (queryKey: readonly unknown[]) => {
    const id = JSON.stringify(queryKey);
    const open = windows.get(id);
    if (open) {
      open.pending = true;
      return;
    }
    refresh(queryKey);
    const window: { pending: boolean; timer: ReturnType<typeof setTimeout> | undefined } = { pending: false, timer: undefined };
    const close = () => {
      if (!window.pending) {
        windows.delete(id);
        return;
      }
      window.pending = false;
      refresh(queryKey);
      window.timer = setTimeout(close, REFRESH_WINDOW_MS);
    };
    window.timer = setTimeout(close, REFRESH_WINDOW_MS);
    windows.set(id, window);
  };
  const dispose = () => {
    for (const window of windows.values()) clearTimeout(window.timer);
    windows.clear();
  };
  return { request, dispose };
}

export function CoreProvider({ boot, children }: { boot: AppBoot; children: ReactNode }) {
  const client: QueryClient = useQueryClient();
  const { core } = boot;
  useEffect(() => {
    const refresher = createRefresher(client);
    const unsubscribe = core.subscribe((e) => {
      for (const queryKey of STALE[e.type]) refresher.request(queryKey);
    });
    return () => {
      unsubscribe();
      refresher.dispose();
    };
  }, [core, client]);
  const value = useMemo(
    () => ({
      core,
      simulator: boot.simulator,
      uiPlugins: boot.uiPlugins,
      mcp: boot.mcp,
      shell: boot.shell,
      notices: boot.notices ?? [],
    }),
    [boot],
  );
  return <CoreContext.Provider value={value}>{children}</CoreContext.Provider>;
}

function useCoreContext(): CoreContextValue {
  const value = useContext(CoreContext);
  if (value === null) throw new Error("useCore must be called inside CoreProvider");
  return value;
}

export function useCore(): CoreClient {
  return useCoreContext().core;
}

export function useMcp(): McpBoot | null {
  return useCoreContext().mcp;
}

export function useSimulator(): Simulator | null {
  return useCoreContext().simulator;
}

export function useShell(): SbBridge | null {
  return useCoreContext().shell;
}

export function useUiPlugins(): PluginModule[] {
  return useCoreContext().uiPlugins;
}

export function useNotices(): string[] {
  return useCoreContext().notices;
}
