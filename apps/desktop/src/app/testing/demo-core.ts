import "fake-indexeddb/auto";
import { bootDemo, type BootResult } from "../../demo/boot";
import { createIdbRepository } from "../../demo/idb-repository";
import { createWorld } from "../../demo/world";

// Fake LockManager: the callback always gets the lock.
const grantedLocks = {
  request: (name: string, _options: unknown, cb: (lock: unknown) => unknown) =>
    Promise.resolve(cb({ name, mode: "exclusive" })),
} as unknown as LockManager;

// The real demo core on fake IndexedDB. The tick loop is off, so tests drive it through the UI only.
export async function bootTestDemo() {
  const repo = await createIdbRepository("t-" + crypto.randomUUID());
  const world = await createWorld("w-" + crypto.randomUUID());
  const boot: BootResult = await bootDemo({ repo, world, locks: grantedLocks, autoTick: false });
  if (boot.status !== "ready") throw new Error("expected ready boot");
  return { boot, repo };
}
