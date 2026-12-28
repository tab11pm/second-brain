import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const jsdomSetup = [fileURLToPath(new URL("./vitest.setup.ts", import.meta.url))];

const project = (dir: string, environment: "node" | "jsdom" = "node", exclude: string[] = []) => ({
  root: dir,
  test: {
    name: dir,
    environment,
    passWithNoTests: true,
    ...(exclude.length ? { exclude: [...configDefaults.exclude, ...exclude] } : {}),
    ...(environment === "jsdom" ? { setupFiles: jsdomSetup } : {}),
  },
});

export default defineConfig({
  test: {
    passWithNoTests: true,
    // Playwright specs run under `npm run e2e`, not here.
    exclude: [...configDefaults.exclude, "e2e/**"],
    projects: [
      project("packages/plugin-sdk"),
      project("packages/core"),
      project("packages/ui", "jsdom"),
      project("apps/core-host"),
      project("apps/desktop", "jsdom", ["electron/**"]),
      project("apps/desktop/electron"),
      project("plugins/codex"),
      project("plugins/codex-provider"),
      project("plugins/claude-code"),
      project("plugins/openai-compatible"),
      project("personal-plugins/claude-subscription"),
      project("plugins/dashboard", "jsdom"),
      project("examples/plugin-template", "jsdom"),
      project("examples/incompatible-plugin"),
    ],
  },
});
