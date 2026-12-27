import { cp, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(here, "dist");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const name of ["plugin.json", "backend.js", "ui.js", "fixtures"]) {
  await cp(join(here, name), join(output, name), { recursive: true });
}
console.log(`Prebuilt plugin folder: ${output}`);
