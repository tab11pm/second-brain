import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreClient, CoreStatus } from "@second-brain/plugin-sdk";
import { DashboardPage } from "./DashboardPage";

afterEach(cleanup);

const status: CoreStatus = {
  paused: false,
  providerConfigured: true,
  jobCounts: { queued: 2, running: 0, succeeded: 5, retry_wait: 0, failed: 1, cancelled: 0 },
  blockedCount: 0,
  lastImportAt: null,
  lastErrors: [],
  counts: { projects: 3, sessions: 12, messages: 60, cards: 15 },
};

// Only the methods the dashboard calls; the test does not need the rest of CoreClient.
const fakeCore = {
  getStatus: async () => status,
  listJobs: async () => [],
  listSources: async () => [],
} as unknown as CoreClient;

describe("dashboard plugin", () => {
  it("renders counts from core", async () => {
    render(<DashboardPage core={fakeCore} pluginId="dashboard" />);
    expect(await screen.findByText("60")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("15")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });
});
