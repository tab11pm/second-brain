import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createRuntimeFs } from "./runtime-fs";

const dirs: string[] = [];
async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), "sb-runtime-fs-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });

describe("runtime read-only filesystem", () => {
  test("reads ranges in UTF-16 code units across non-ASCII and surrogate boundaries", async () => {
    const root = await tempDir();
    const path = join(root, "events.jsonl");
    const value = "A😀Б𐐷Z";
    await writeFile(path, value, "utf8");
    const fs = createRuntimeFs();
    expect(await fs.readText(path)).toBe(value);
    expect(await fs.readText(path, { start: 1, end: 5 })).toBe(value.slice(1, 5));
    expect(await fs.readText(path, { start: 3, end: 5 })).toBe("Б𐐷".slice(0, 2));
  });

  test("reports actual size and does not follow symlinks", async () => {
    const root = await tempDir();
    const nested = join(root, "nested");
    await mkdir(nested);
    const file = join(nested, "one.jsonl");
    await writeFile(file, "🙂", "utf8");
    await symlink(file, join(root, "linked.jsonl"));
    const fs = createRuntimeFs();
    expect((await fs.stat(file))?.size).toBe(4);
    expect((await fs.stat(join(root, "linked.jsonl")))).toBeNull();
    expect((await fs.list(root)).map((item) => item.path)).toEqual([nested]);
  });

  test("keeps sparse UTF-16 checkpoints bounded and exact over repeated random ranges", async () => {
    const root = await tempDir();
    const path = join(root, "large.jsonl");
    const value = ("a😀Ж𐐷".repeat(24_000));
    await writeFile(path, value, "utf8");
    const fs = createRuntimeFs();
    const stat = await fs.stat(path);
    expect(stat?.size).toBe(Buffer.byteLength(value));
    for (let index = 0; index < 80; index += 1) {
      const start = (index * 7919) % value.length;
      const end = Math.min(value.length, start + 113);
      expect(await fs.readText(path, { start, end })).toBe(value.slice(start, end));
    }
    expect(await fs.readText(path, { start: value.length + 100, end: value.length + 120 })).toBe("");
  });
});
