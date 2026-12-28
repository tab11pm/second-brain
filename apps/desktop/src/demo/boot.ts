import {
  callMcpTool,
  createCore,
  DEFAULT_SYNC_INTERVAL_MS,
  MCP_TOOLS,
  mcpClientConfig,
  nextSyncAt,
  STORE_NAMES,
  type Core,
  type McpResult,
  type McpToolName,
  type Repository,
  type StoreName,
} from "@second-brain/core";
import { SbError, type PluginModule } from "@second-brain/plugin-sdk";
import { createFakeLlmFetch } from "./fake-llm";
import { createIdbRepository } from "./idb-repository";
import { bundled, installCandidates } from "./plugins";
import { PREPARED_CARDS } from "./seed/prepared-cards";
import { createSimulator, type Simulator } from "./simulator";
import { createWorld, type World } from "./world";

export type BootResult =
  | {
      status: "ready";
      core: Core;
      simulator: Simulator;
      uiPlugins: PluginModule[];
      mcp: {
        tools: readonly McpToolName[];
        config: string;
        call(name: McpToolName, args: Record<string, unknown>, appClosed: boolean): Promise<McpResult>;
      };
    }
  | { status: "locked" };

export interface BootOptions {
  repo?: Repository;
  world?: World;
  locks?: LockManager;
  // Tests turn the tick loop off and drive the core themselves.
  autoTick?: boolean;
}

const LOCK_NAME = "second-brain-core";
const ONBOARDED_KEY = "sb-onboarded";
const FAST_TICK_MS = 50;
const SLOW_TICK_MS = 500;

// Resolves once this tab knows whether it owns the core. The lock callback never returns
// while the tab is open, so the lock lasts as long as the tab.
export function bootDemo(o: BootOptions = {}): Promise<BootResult> {
  const locks = o.locks ?? navigator.locks;
  return new Promise<BootResult>((resolve, reject) => {
    locks
      .request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (lock === null) {
          resolve({ status: "locked" });
          return;
        }
        try {
          resolve(await start(o));
        } catch (e) {
          reject(e);
          return;
        }
        await new Promise<never>(() => {});
      })
      .catch(reject);
  });
}

async function start(o: BootOptions): Promise<Extract<BootResult, { status: "ready" }>> {
  const repo = o.repo ?? (await createIdbRepository());
  const world = o.world ?? (await createWorld());
  const simulator = createSimulator({ world, onReset: () => resetDemo(repo) });
  // Stage 1 has no network: the core only ever gets the demo endpoint, never the real fetch.
  const fetch = createFakeLlmFetch({ flags: simulator.flags, prepared: PREPARED_CARDS });
  // The key lives only in this closure (LLM-07).
  let apiKey: string | null = null;
  const secrets = {
    get: () => apiKey,
    set: (v: string | null) => {
      apiKey = v;
    },
    storage: "memory" as const,
  };
  const core = await createCore({
    repo,
    fs: world,
    fetch,
    now: () => new Date(),
    platform: "linux",
    bundled,
    installCandidates,
    secrets,
  });
  if (o.autoTick ?? true) startTicking(core, simulator);
  return {
    status: "ready",
    core,
    simulator,
    uiPlugins: [...bundled, ...installCandidates].filter((m) => m.uiPage !== undefined),
    mcp: {
      tools: MCP_TOOLS,
      config: mcpClientConfig(),
      call: (name, args, appClosed) => callMcpTool(appClosed ? null : core, name, args),
    },
  };
}

// Clears every store, then reloads: deleting the database would fail while this tab is connected.
async function resetDemo(repo: Repository): Promise<void> {
  const empty = Object.fromEntries(STORE_NAMES.map((s) => [s, []])) as Record<StoreName, never[]>;
  await repo.replaceAll(empty);
  location.reload();
}

// One self-rescheduling loop per job lane and one for the sync, as in the host: a long card does not hold up
// imports or the sync. The delay follows the current speed flag on the next pass.
function startTicking(core: Core, simulator: Simulator): void {
  const delay = () => (simulator.flags().speed === 0 ? FAST_TICK_MS : SLOW_TICK_MS);
  for (const lane of ["import", "card"] as const) {
    const pass = async (): Promise<void> => {
      await attempt("tick", () => core.tick(lane));
      setTimeout(() => void pass(), delay());
    };
    void pass();
  }
  let lastSyncAt: Date | null = null;
  const syncPass = async (): Promise<void> => {
    const now = new Date();
    const due = lastSyncAt === null || nextSyncAt(lastSyncAt, DEFAULT_SYNC_INTERVAL_MS, now).getTime() <= now.getTime();
    if (isOnboarded() && due) {
      lastSyncAt = now;
      await attempt("sync", () => core.runSync());
    }
    setTimeout(() => void syncPass(), delay());
  };
  void syncPass();
}

// Logs the error code only, never the payload.
async function attempt(label: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.error(`[demo] ${label} failed`, e instanceof SbError ? e.code : "unknown");
  }
}

function isOnboarded(): boolean {
  try {
    return localStorage.getItem(ONBOARDED_KEY) === "1";
  } catch {
    return false;
  }
}
