import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { noDemoModules } from "./electron/no-demo-plugin";

const root = import.meta.dirname;

// Renderer for the Electron window: the page is served from app://host, so no dev server and no inlining.
export default defineConfig({
  root,
  plugins: [react(), tailwindcss(), noDemoModules()],
  build: {
    outDir: "dist/renderer",
    emptyOutDir: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: resolve(root, "electron.html"),
        "shared/react": resolve(root, "src/shared/react.ts"),
        "shared/react-jsx-runtime": resolve(root, "src/shared/react-jsx-runtime.ts"),
        "shared/react-dom": resolve(root, "src/shared/react-dom.ts"),
        "shared/react-dom-client": resolve(root, "src/shared/react-dom-client.ts"),
        "shared/ui": resolve(root, "src/shared/ui.ts"),
        "shared/plugin-sdk": resolve(root, "src/shared/plugin-sdk.ts"),
      },
      output: { entryFileNames: "[name].js", chunkFileNames: "assets/[name]-[hash].js" },
      preserveEntrySignatures: "strict",
    },
  },
});
