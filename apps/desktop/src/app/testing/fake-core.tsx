import type { ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { CoreClient, CoreStatus, PluginModule } from "@second-brain/plugin-sdk";
import type { DemoFlags, Simulator } from "../../demo/simulator";
import { CoreProvider, type ReadyBoot } from "../core-context";
import { createQueryClient } from "../queries";

const STATUS: CoreStatus = {
  paused: false,
  providerConfigured: false,
  jobCounts: { queued: 0, running: 0, succeeded: 0, retry_wait: 0, failed: 0, cancelled: 0 },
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

export interface AppOptions {
  core?: CoreClient;
  simulator?: Partial<Simulator>;
  route?: string;
  uiPlugins?: PluginModule[];
  onboarded?: boolean;
  mcp?: Partial<ReadyBoot["mcp"]>;
}

// Renders `ui` inside the same providers the app uses, at `route`, with a fake core.
export function renderWithApp(ui: ReactNode, o: AppOptions = {}) {
  if (o.onboarded ?? true) localStorage.setItem("sb-onboarded", "1");
  else localStorage.removeItem("sb-onboarded");
  const boot = {
    status: "ready",
    core: o.core ?? createFakeCore(),
    simulator: createFakeSimulator(o.simulator),
    uiPlugins: o.uiPlugins ?? [],
    mcp: { tools: [], config: "", call: async () => Promise.reject(new Error("not faked")), ...o.mcp },
  } as unknown as ReadyBoot;
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <CoreProvider boot={boot}>
        <MemoryRouter initialEntries={[o.route ?? "/status"]}>{ui}</MemoryRouter>
      </CoreProvider>
    </QueryClientProvider>,
  );
}
