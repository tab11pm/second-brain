import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { bootDemo, type BootResult } from "./boot";
import { createIdbRepository } from "./idb-repository";
import { createWorld } from "./world";

// Fake LockManager: the callback gets a lock (granted) or null (already held elsewhere).
const grantedLocks = {
  request: (name: string, _options: unknown, cb: (lock: unknown) => unknown) =>
    Promise.resolve(cb({ name, mode: "exclusive" })),
} as unknown as LockManager;

const lockedLocks = {
  request: (_name: string, _options: unknown, cb: (lock: unknown) => unknown) => Promise.resolve(cb(null)),
} as unknown as LockManager;

async function bootReady(): Promise<Extract<BootResult, { status: "ready" }>> {
  const repo = await createIdbRepository("test-" + crypto.randomUUID());
  const world = await createWorld("test-" + crypto.randomUUID());
  const result = await bootDemo({ repo, world, locks: grantedLocks, autoTick: false });
  if (result.status !== "ready") throw new Error("expected ready boot");
  return result;
}

describe("bootDemo", () => {
  test("second tab gets locked status", async () => {
    const repo = await createIdbRepository("test-" + crypto.randomUUID());
    const world = await createWorld("test-" + crypto.randomUUID());
    const result = await bootDemo({ repo, world, locks: lockedLocks, autoTick: false });
    expect(result).toEqual({ status: "locked" });
    expect(await repo.dump()).toMatchObject({ messages: [], sessions: [] });
  });

  test("boot on empty storage has empty knowledge base", async () => {
    const repo = await createIdbRepository("test-" + crypto.randomUUID());
    const world = await createWorld("test-" + crypto.randomUUID());
    const result = await bootDemo({ repo, world, locks: grantedLocks, autoTick: false });
    expect(result.status).toBe("ready");
    expect((await repo.dump()).messages).toEqual([]);
  });

  test("ready boot installs bundled plugins enabled", async () => {
    const { core } = await bootReady();
    const enabled = (await core.listPlugins()).filter((p) => p.state === "enabled").map((p) => p.id);
    expect(enabled.sort()).toEqual(["claude-code", "codex", "dashboard", "openai-compatible"]);
  });

  test("mcp.call with appClosed gives core_unavailable", async () => {
    const { mcp } = await bootReady();
    await expect(mcp.call("get_status", {}, true)).rejects.toMatchObject({ code: "core_unavailable" });
  });
});
