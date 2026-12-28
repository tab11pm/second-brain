import { mkdir, mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeBridgeProfile, removeStaleBridgeProfiles } from "./bridge-cleanup";

const DAY_MS = 24 * 60 * 60 * 1000;
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sb-bridge-cleanup-"));
  dirs.push(dir);
  return dir;
}

describe("bridge profile cleanup", () => {
  it("removes day-old bridge profiles and keeps fresh ones and unrelated names", async () => {
    const temp = await tempDir();
    const now = Date.now();
    const old = join(temp, "second-brain-bridge-old");
    const fresh = join(temp, "second-brain-bridge-fresh");
    const unrelated = join(temp, "other-old");
    for (const dir of [old, fresh, unrelated]) await mkdir(dir);
    const past = new Date(now - 2 * DAY_MS);
    await utimes(old, past, past);
    await utimes(unrelated, past, past);

    await removeStaleBridgeProfiles(temp, now);

    await expect(stat(old)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(fresh)).resolves.toBeDefined();
    await expect(stat(unrelated)).resolves.toBeDefined();
  });

  it("does not throw when a removal fails, and keeps going", async () => {
    const temp = await tempDir();
    const now = Date.now();
    const old = join(temp, "second-brain-bridge-old");
    await mkdir(old);
    const past = new Date(now - 2 * DAY_MS);
    await utimes(old, past, past);

    await expect(
      removeStaleBridgeProfiles(temp, now, async () => {
        throw new Error("locked");
      }),
    ).resolves.toBeUndefined();
    await expect(stat(old)).resolves.toBeDefined();
  });

  it("removes one profile and never throws, even when it is already gone", async () => {
    const temp = await tempDir();
    await expect(removeBridgeProfile(join(temp, "missing"))).resolves.toBeUndefined();
    await expect(removeBridgeProfile("")).resolves.toBeUndefined();
  });
});
