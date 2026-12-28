import codex from "@second-brain/plugin-codex";
import claudeCode from "@second-brain/plugin-claude-code";
import type { PluginModule } from "@second-brain/plugin-sdk";
import { homedir } from "node:os";
import { join } from "node:path";

const dashboard: PluginModule = {
  manifest: {
    id: "dashboard",
    name: "Обзор",
    version: "0.1.0",
    apiVersionRange: "^1.0.0",
    description: "Обзор базы знаний: объём, активность, источники и очередь.",
    author: "Second Brain",
    license: "MIT",
    capabilities: ["ui-page"],
    entries: { ui: "src/DashboardPage.tsx" },
  },
  uiPage: { navLabel: "Обзор", Component: () => null },
};

function withRoots(module: PluginModule, roots: (platform: "linux" | "win32") => string[]): PluginModule {
  return {
    ...module,
    manifest: { ...module.manifest, name: module.manifest.id === "codex" ? "Codex" : "Claude Code" },
    connector: module.connector ? { ...module.connector, defaultRoots: roots } : undefined,
  };
}

export function createRuntimePlugins(env: NodeJS.ProcessEnv = process.env): PluginModule[] {
  const home = homedir();
  const codexHome = env.CODEX_HOME || join(home, ".codex");
  const claudeHome = env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  return [
    withRoots(codex, () => [join(codexHome, "sessions")]),
    withRoots(claudeCode, () => [join(claudeHome, "projects")]),
    dashboard,
  ];
}
