import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { PluginContext } from "@second-brain/plugin-sdk";
import { inspectPluginFolder, lazyPluginModule } from "../../../apps/core-host/src/external-plugin-registry";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(ROOT, "dist");

describe("claude-subscription build", () => {
  it("builds a self-contained backend and a plugin.json equal to the runtime manifest, and the external registry activates it", async () => {
    execFileSync(process.execPath, [join(ROOT, "build.mjs")], { stdio: "pipe" });
    const backend = readFileSync(join(DIST, "backend.js"), "utf8");
    // Only Node built-ins may stay external; everything else is bundled.
    const imports = [...backend.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]!);
    expect(imports.every((id) => id.startsWith("node:"))).toBe(true);

    const inspection = await inspectPluginFolder(DIST);
    expect(inspection.compatibility).toBe("compatible");
    expect(inspection.manifest).toEqual(JSON.parse(readFileSync(join(ROOT, "plugin.json"), "utf8")));

    const plugin = lazyPluginModule(DIST, inspection);
    await plugin.activate!({} as PluginContext);
    expect(plugin.llmProvider).toBeDefined();
    expect(plugin.llmProvider).toMatchObject({ auth: "none", executable: "claude", defaults: { timeoutMs: 300_000, maxInputChars: 40_000 } });
    expect(plugin.llmProvider?.listModels).toBeTypeOf("function");
  }, 60_000);
});
