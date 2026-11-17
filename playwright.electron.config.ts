import { defineConfig } from "@playwright/test";

// Runs the built Electron app (apps/desktop/dist); `npm run e2e:electron` builds it first.
export default defineConfig({
  testDir: "e2e-electron",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  projects: [{ name: "electron" }],
});
