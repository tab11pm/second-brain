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
    rollupOptions: { input: resolve(root, "electron.html") },
  },
});
