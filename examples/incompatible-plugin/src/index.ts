import { definePlugin, type PluginManifest } from "@second-brain/plugin-sdk";

// Requires host API 2.x, so the host shows the reason and never activates it (J-05).
const manifest: PluginManifest = {
  id: "example.incompatible",
  name: "Пример: несовместимый плагин",
  version: "0.1.0",
  apiVersionRange: "^2.0.0",
  description: "Пример плагина с apiVersionRange ^2.0.0: хост 1.x его не запускает.",
  author: "Second Brain (пример)",
  license: "MIT",
  capabilities: ["ui-page"],
  entries: { ui: "src/index.ts" },
};

export default definePlugin({
  manifest,
  uiPage: {
    navLabel: "Несовместимый пример",
    Component: () => "Этот плагин несовместим с текущей версией хоста.",
  },
});
