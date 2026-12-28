import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const SKIP = new Set(["node_modules", "dist", ".tsbuild", "coverage", "test-results"]);

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIP.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

// The personal plugin is installed by hand; the shipped app must never reach for it.
describe("personal plugin isolation", () => {
  it("no file under apps/ or packages/ mentions personal-plugins", () => {
    const offenders = [...filesUnder(join(REPO, "apps")), ...filesUnder(join(REPO, "packages"))]
      .filter((file) => /\.(ts|tsx|js|mjs|cjs|json)$/.test(file))
      .filter((file) => readFileSync(file, "utf8").includes("personal-plugins"))
      .map((file) => relative(REPO, file));
    expect(offenders).toEqual([]);
  });
});
