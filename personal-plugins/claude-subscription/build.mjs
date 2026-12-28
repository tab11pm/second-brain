// Bundles src/index.ts into dist/backend.js (one ES module; Node built-ins stay external) and copies plugin.json,
// which must equal the runtime manifest exactly.
import { cpSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, "dist");
rmSync(dist, { recursive: true, force: true });

await build({
  root,
  configFile: false,
  logLevel: "warn",
  build: {
    ssr: join(root, "src", "index.ts"),
    outDir: dist,
    emptyOutDir: true,
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "backend.js" } },
  },
  ssr: { noExternal: true },
});
cpSync(join(root, "plugin.json"), join(dist, "plugin.json"));
