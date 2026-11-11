import { defineConfig } from "vitest/config";

const project = (dir: string, environment: "node" | "jsdom" = "node") => ({
  root: dir,
  test: { name: dir, environment, passWithNoTests: true },
});

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      project("packages/plugin-sdk"),
      project("packages/core"),
      project("packages/ui", "jsdom"),
      project("apps/desktop", "jsdom"),
      project("plugins/codex"),
      project("plugins/claude-code"),
      project("plugins/openai-compatible"),
      project("plugins/dashboard", "jsdom"),
      project("examples/plugin-template", "jsdom"),
      project("examples/incompatible-plugin"),
    ],
  },
});
