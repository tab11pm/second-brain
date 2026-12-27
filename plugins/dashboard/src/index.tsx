import { definePlugin, type PluginManifest } from "@second-brain/plugin-sdk";
import { DashboardPage } from "./DashboardPage";
import { strings } from "./strings";

const manifest: PluginManifest = {
  id: "dashboard",
  name: strings.name,
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  description: strings.manifestDescription,
  author: "Second Brain",
  license: "MIT",
  capabilities: ["ui-page"],
  entries: { ui: "src/DashboardPage.tsx" },
};

export default definePlugin({
  manifest,
  uiPage: { navLabel: strings.navLabel, layout: "panes", Component: DashboardPage },
});
