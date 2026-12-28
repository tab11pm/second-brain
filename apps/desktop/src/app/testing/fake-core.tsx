import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { CoreClient, CoreStatus, PluginModule } from "@second-brain/plugin-sdk";
import type { SbBridge } from "@second-brain/core-host/bridge";
import type { DemoFlags, Simulator } from "../../demo/simulator";
import { CoreProvider, type AppBoot, type McpBoot } from "../core-context";
import { createQueryClient } from "../queries";
import { silentPlayer, type SoundPlayer } from "../sounds/player";
import { createSoundScheduler } from "../sounds/scheduler";
import { SoundsProvider } from "../sounds/context";

const STATUS: CoreStatus = {
  paused: false,
  providerConfigured: false,
  jobCounts: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 },
  jobCountsByType: { import: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 }, card: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 } },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 0, sessions: 0, messages: 0, cards: 0 },
};

// Harmless defaults; a test overrides only the methods it cares about.
export function createFakeCore(overrides: Partial<CoreClient> = {}): CoreClient {
  const defaults: Partial<CoreClient> = {
    getStatus: async () => STATUS,
    listSources: async () => [],
    listProjects: async () => [],
    listJobs: async () => [],
    listTombstones: async () => [],
    listPlugins: async () => [],
    listInstallCandidates: async () => [],
    search: async () => ({ items: [], total: 0, cursor: null, hasMore: false }),
    listRecentCards: async () => ({
      items: [],
      total: 0,
      counts: { fact: 0, decision: 0, problem: 0, solution: 0, constraint: 0 },
      cursor: null,
      hasMore: false,
    }),
    listReplacements: async () => [],
    listModels: async () => ({ ok: true, models: [] }),
    subscribe: () => () => {},
  };
  return { ...defaults, ...overrides } as CoreClient;
}

const FLAGS: DemoFlags = { keyError: false, offline: false, parserError: false, speed: 1 };

export function createFakeSimulator(overrides: Partial<Simulator> = {}): Simulator {
  return {
    flags: () => FLAGS,
    setFlag: () => {},
    addNewMessages: async () => {},
    addNewProject: async () => {},
    resetDemo: async () => {},
    ...overrides,
  };
}

// The Electron bridge; by default there is none, as in the browser demo.
export function createFakeShell(
  o: { core?: Partial<SbBridge["core"]>; shell?: Partial<SbBridge["shell"]> } = {},
): SbBridge {
  return {
    core: {
      call: async () => ({ ok: true, value: null }),
      onEvent: () => () => {},
      onHostState: () => () => {},
      restartHost: async () => {},
      ...o.core,
    },
    shell: { getCloseAction: async () => null, setCloseAction: async () => {}, ...o.shell },
  };
}

export interface AppOptions {
  core?: CoreClient;
  // null leaves the demo service out, as Electron does.
  simulator?: Partial<Simulator> | null;
  route?: string;
  uiPlugins?: PluginModule[];
  onboarded?: boolean;
  mcp?: Partial<McpBoot> | null;
  shell?: SbBridge | null;
  notices?: string[];
  // Records the voices the screens play; silent when left out.
  sounds?: SoundPlayer;
}

// Renders `ui` inside the same providers the app uses, at `route`, with a fake core.
export function renderWithApp(ui: ReactNode, o: AppOptions = {}) {
  if (o.onboarded ?? true) localStorage.setItem("sb-onboarded", "1");
  else localStorage.removeItem("sb-onboarded");
  const boot: AppBoot = {
    core: o.core ?? createFakeCore(),
    simulator: o.simulator === null ? null : createFakeSimulator(o.simulator),
    uiPlugins: o.uiPlugins ?? [],
    mcp:
      o.mcp === null
        ? null
        : { tools: [], config: "", call: async () => Promise.reject(new Error("not faked")), ...o.mcp },
    shell: o.shell ?? null,
    notices: o.notices,
  };
  // The screens get the same scheduler the app has: voices play after the tap window.
  const sounds = createSoundScheduler(o.sounds ?? silentPlayer);
  return render(
    <SoundsProvider player={sounds}>
      <QueryClientProvider client={createQueryClient(sounds)}>
        <CoreProvider boot={boot}>
          <MemoryRouter initialEntries={[o.route ?? "/status"]}>{ui}</MemoryRouter>
        </CoreProvider>
      </QueryClientProvider>
    </SoundsProvider>,
  );
}
