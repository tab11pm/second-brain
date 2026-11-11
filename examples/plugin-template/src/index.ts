import { definePlugin, type PluginManifest } from "@second-brain/plugin-sdk";
import { connector } from "./connector";
import { StatsPage } from "./StatsPage";
import { strings } from "./strings";

// The demo disk seeds these files (ledger R10); the desktop imports them from here.
export { FIXTURE_ROOT, fixtureFiles } from "./fixtures";

const manifest: PluginManifest = {
  id: "example.json-sessions",
  name: strings.manifestName,
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  description: strings.manifestDescription,
  author: "Second Brain (пример)",
  license: "MIT",
  capabilities: ["connector", "ui-page"],
  entries: { backend: "src/index.ts", ui: "src/StatsPage.tsx" },
  declaredAccess: ["/home/demo/json-sessions"],
};

export default definePlugin({
  manifest,
  connector,
  uiPage: { navLabel: strings.navLabel, Component: StatsPage },
});
