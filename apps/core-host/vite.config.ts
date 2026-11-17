import { defineConfig } from "vite";

// The core host runs in a utilityProcess: every workspace package and zod are bundled, node:* stays external.
export default defineConfig({
  root: import.meta.dirname,
  build: {
    ssr: "src/main.ts",
    outDir: "../desktop/dist/core-host",
    emptyOutDir: false,
    target: "node22",
    minify: false,
    rollupOptions: { output: { format: "es", entryFileNames: "main.mjs" } },
  },
  ssr: { noExternal: true },
});
