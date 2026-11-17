import { defineConfig } from "vite";

// `--mode main` builds the main process (ESM), `--mode preload` the preload (one CJS file for the sandbox).
export default defineConfig(({ mode }) => {
  const preload = mode === "preload";
  return {
    root: import.meta.dirname,
    build: {
      outDir: "dist/electron",
      emptyOutDir: false,
      target: "node22",
      minify: false,
      lib: {
        entry: preload ? "electron/preload.ts" : "electron/main.ts",
        formats: [preload ? "cjs" : "es"],
        fileName: () => (preload ? "preload.cjs" : "main.mjs"),
      },
      rollupOptions: { external: [/^electron$/, /^node:/] },
    },
  };
});
