import "fake-indexeddb/auto";
import { describe, expect, test } from "vitest";
import { createWorld } from "./world";

describe("virtual disk (World)", () => {
  test("list and stat see files and implied directories; readText honours range and not_found", async () => {
    const world = await createWorld(`world-${crypto.randomUUID()}`);
    await world.write("/a/b/c.txt", "123");
    await world.write("/a/d.txt", "xy");
    const children = (await world.list("/a")).map((e) => [e.path, e.kind, e.size]);
    expect(children.sort()).toEqual([
      ["/a/b", "dir", 0],
      ["/a/d.txt", "file", 2],
    ]);
    expect((await world.stat("/a/b"))?.kind).toBe("dir");
    expect(await world.stat("/zzz")).toBeNull();
    expect(await world.readText("/a/b/c.txt", { start: 1 })).toBe("23");
    await expect(world.readText("/nope")).rejects.toMatchObject({ code: "not_found" });
  });

  test("append creates or extends a file; remove deletes it", async () => {
    const world = await createWorld(`world-${crypto.randomUUID()}`);
    await world.append("/log.txt", "a");
    await world.append("/log.txt", "b");
    expect(await world.readText("/log.txt")).toBe("ab");
    await world.remove("/log.txt");
    expect(await world.stat("/log.txt")).toBeNull();
  });
});
