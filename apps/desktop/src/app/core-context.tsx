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
}

interface CoreContextValue {
  core: CoreClient;
  simulator: Simulator | null;
  uiPlugins: PluginModule[];
  mcp: McpBoot | null;
  shell: SbBridge | null;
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

export function CoreProvider({ boot, children }: { boot: AppBoot; children: ReactNode }) {
  const client: QueryClient = useQueryClient();
  const { core } = boot;
  useEffect(
    () =>
      core.subscribe((e) => {
        for (const queryKey of STALE[e.type]) void client.invalidateQueries({ queryKey });
      }),
    [core, client],
  );
  const value = useMemo(
    () => ({ core, simulator: boot.simulator, uiPlugins: boot.uiPlugins, mcp: boot.mcp, shell: boot.shell }),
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
