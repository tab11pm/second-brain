import { describe, expect, it } from "vitest";
import { isTemporaryPath } from "./project-paths";

describe("isTemporaryPath", () => {
  it("recognises system temporary folders as whole path segments", () => {
    for (const p of ["/tmp", "/tmp/x", "/var/tmp/a", "/private/tmp/a", "/var/folders/ab/T/x", "/dev/shm/x"]) {
      expect(isTemporaryPath(p), p).toBe(true);
    }
    expect(isTemporaryPath("C:\\Users\\u\\AppData\\Local\\Temp\\proj")).toBe(true);
    expect(isTemporaryPath("C:\\Windows\\Temp\\proj")).toBe(true);
  });

  it("does not count prefixes that only look like temporary folders", () => {
    for (const p of ["/tmpfoo", "/home/u/tmp", "/home/u/tmp/x", "/var/tmpx", "/work/a", "D:\\Windows\\Temporary"]) {
      expect(isTemporaryPath(p), p).toBe(false);
    }
    expect(isTemporaryPath(null)).toBe(false);
  });
});
