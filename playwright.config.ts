import { defineConfig } from "@playwright/test";

// PLAYWRIGHT_CHROMIUM_PATH points at a system Chromium when Playwright's own browser download is blocked.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  // The long demo scenario takes up to ~13 s on mains power and more on battery; 30 s cut it mid-step.
  timeout: 120_000,
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 1024, height: 700 },
    locale: "ru-RU",
    timezoneId: "UTC",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "npm run dev -w @second-brain/desktop",
    url: "http://localhost:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
