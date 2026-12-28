// Builds the Electron app into apps/desktop/dist: it runs from there and is packaged from there.
import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(desktop, "..", "..");
const dist = join(desktop, "dist");
// Vite's .bin entry is a shell script on Windows, so its JS entry runs under this same Node.
const vite = join(repo, "node_modules", "vite", "bin", "vite.js");

const run = (args, cwd) => execFileSync(process.execPath, [vite, ...args], { cwd, stdio: "inherit" });

rmSync(dist, { recursive: true, force: true });
cpSync(join(desktop, "electron", "assets"), join(dist, "electron", "assets"), { recursive: true });
run(["build", "-c", "vite.main.config.ts", "--mode", "main"], desktop);
run(["build", "-c", "vite.main.config.ts", "--mode", "preload"], desktop);
run(["build", "-c", "vite.electron.config.ts"], desktop);
renameSync(join(dist, "renderer", "electron.html"), join(dist, "renderer", "index.html"));
run(["build", "-c", "vite.config.ts"], join(repo, "apps", "core-host"));

const { version } = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8"));
writeFileSync(
  join(dist, "package.json"),
  JSON.stringify(
    { name: "second-brain", productName: "Second Brain", version, type: "module", main: "electron/main.mjs" },
    null,
    2,
  ) + "\n",
);
