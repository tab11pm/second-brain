import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { inspectPluginFolder, installPluginFolder, rollbackPluginInstall } from "./external-plugin-registry";

const dirs: string[] = [];
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "sb-external-plugin-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

const manifest = (overrides: Record<string, unknown> = {}) => ({
  id: "sample.connector",
  name: "Sample connector",
  version: "1.0.0",
  apiVersionRange: "^1.0.0",
  description: "Fictional JSON sessions",
  author: "Example",
  license: "MIT",
  capabilities: ["connector"],
  entries: { backend: "index.js" },
  ...overrides,
});

async function packageFolder(root: string, value: unknown = manifest()) {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, "plugin.json"), JSON.stringify(value));
  await writeFile(join(root, "index.js"), "export default {};\n");
  return root;
}

describe("external plugin registry", () => {
  test("rejects unsafe entry paths, symlinks, missing artifacts, reserved IDs, and incompatible APIs", async () => {
    const root = await tempDir();
    await packageFolder(join(root, "unsafe"), manifest({ entries: { backend: "../outside.js" } }));
    await expect(inspectPluginFolder(join(root, "unsafe"))).rejects.toMatchObject({ code: "plugin_unsafe_path" });
    const missing = join(root, "missing");
    await packageFolder(missing, manifest({ entries: { backend: "missing.js" } }));
    await expect(inspectPluginFolder(missing)).rejects.toMatchObject({ code: "plugin_artifact_missing" });
    const reserved = join(root, "reserved");
    await packageFolder(reserved, manifest({ id: "codex" }));
    await expect(inspectPluginFolder(reserved)).rejects.toMatchObject({ code: "plugin_reserved_id" });
    const incompatible = join(root, "incompatible");
    await packageFolder(incompatible, manifest({ apiVersionRange: "^99.0.0" }));
    expect((await inspectPluginFolder(incompatible)).compatibility).toBe("incompatible");
    const linked = join(root, "linked");
    await packageFolder(linked);
    await symlink(join(linked, "index.js"), join(linked, "alias.js"));
    await expect(inspectPluginFolder(linked)).rejects.toMatchObject({ code: "plugin_unsafe_file" });
  });

  test("pins approval to the inspected bytes and restores the previous package on rollback", async () => {
    const root = await tempDir();
    const source = await packageFolder(join(root, "source"));
    const plugins = join(root, "plugins");
    const approved = await inspectPluginFolder(source);
    await writeFile(join(source, "index.js"), "export default { changed: true };\n");
    await expect(installPluginFolder(source, plugins, approved.contentHash)).rejects.toMatchObject({ code: "plugin_changed_after_review" });
    const old = await packageFolder(join(plugins, "sample.connector"));
    await writeFile(join(old, "index.js"), "export default { old: true };\n");
    const replacement = await packageFolder(join(root, "replacement"));
    await writeFile(join(replacement, "index.js"), "export default { new: true };\n");
    const approvedReplacement = await inspectPluginFolder(replacement);
    const installed = await installPluginFolder(replacement, plugins, approvedReplacement.contentHash, true);
    expect(installed.previousPath).not.toBeNull();
    await rollbackPluginInstall(installed.installedPath, installed.previousPath);
    expect(await import(`file://${join(plugins, "sample.connector", "index.js")}?test=rollback`)).toMatchObject({ default: { old: true } });
  });
});
