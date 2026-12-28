import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

const BRIDGE_PREFIX = "second-brain-bridge-";
const DAY_MS = 24 * 60 * 60 * 1000;

// Never throws: on Windows the running app still holds files, and app.exit must follow anyway.
export async function removeBridgeProfile(dir: string): Promise<void> {
  if (!dir) return;
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => undefined);
}

// A day-old profile cannot belong to a running bridge; younger ones are left alone. Best effort, never throws.
export async function removeStaleBridgeProfiles(
  tempDir: string,
  now = Date.now(),
  remove: (dir: string) => Promise<void> = removeBridgeProfile,
): Promise<void> {
  const names = await readdir(tempDir).catch(() => [] as string[]);
  await Promise.all(
    names.filter((name) => name.startsWith(BRIDGE_PREFIX)).map(async (name) => {
      const dir = join(tempDir, name);
      try {
        const info = await stat(dir);
        if (info.isDirectory() && now - info.mtimeMs > DAY_MS) await remove(dir);
      } catch {
        // Locked or vanished in the meantime: the next start tries again.
      }
    }),
  );
}
