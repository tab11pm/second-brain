import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readCloseAction, writeCloseAction } from "./shell-settings";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sb-shell-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("shell settings", () => {
  test("round-trips the close action with 0600 permissions", () => {
    writeCloseAction(dir, "background");
    expect(readCloseAction(dir)).toBe("background");
    expect(statSync(join(dir, "shell.json")).mode & 0o777).toBe(0o600);

    writeCloseAction(dir, "quit");
    expect(readCloseAction(dir)).toBe("quit");
  });

  test("missing, non-JSON or unknown values read as not set", () => {
    expect(readCloseAction(dir)).toBeNull();

    writeFileSync(join(dir, "shell.json"), "{not json");
    expect(readCloseAction(dir)).toBeNull();

    writeFileSync(join(dir, "shell.json"), JSON.stringify({ closeAction: "x" }));
    expect(readCloseAction(dir)).toBeNull();

    writeFileSync(join(dir, "shell.json"), "null");
    expect(readCloseAction(dir)).toBeNull();
  });
});
