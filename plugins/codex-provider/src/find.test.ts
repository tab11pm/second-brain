import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { childEnv, findCodex, findProgram, searchDirs } from "./find";

// Only temp dirs here: a real codex on this machine must never be picked up.
let root: string;
let home: string;
let emptyPath: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "codex-find-test-"));
  home = join(root, "home");
  emptyPath = join(root, "empty");
  await mkdir(home);
  await mkdir(emptyPath);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function executable(file: string): Promise<string> {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, 0o755);
  return file;
}

describe("searchDirs", () => {
  it("lists PATH first, then the home tool dirs, skipping relative and empty entries", () => {
    const env = { PATH: ["/a", "relative", "", "/b"].join(delimiter) };
    expect(searchDirs(env, "/h")).toEqual([
      "/a",
      "/b",
      join("/h", ".local", "bin"),
      join("/h", ".local", "share", "mise", "shims"),
      join("/h", ".local", "share", "mise", "command-wrappers", "bin"),
      join("/h", ".npm-global", "bin"),
      "/usr/local/bin",
      "/opt/homebrew/bin",
    ]);
  });
});

describe("childEnv", () => {
  it("passes only the allowed keys and sets PATH to the given dirs", () => {
    const env = {
      HOME: "/h",
      CODEX_HOME: "/h/.codex",
      LANG: "ru_RU.UTF-8",
      HTTPS_PROXY: "http://proxy",
      OPENAI_API_KEY: "sk-a",
      CODEX_API_KEY: "sk-b",
      SECRET: "z",
      PATH: "/usr/bin",
    };
    const out = childEnv(env, ["/x", "/y"]);
    expect(out).toEqual({
      HOME: "/h",
      CODEX_HOME: "/h/.codex",
      LANG: "ru_RU.UTF-8",
      HTTPS_PROXY: "http://proxy",
      PATH: ["/x", "/y"].join(delimiter),
    });
  });
});

describe("findProgram", () => {
  it("finds any named program in the same dirs, and nothing when it is absent", async () => {
    const shim = await executable(join(home, ".local", "share", "mise", "shims", "claude"));
    expect(await findProgram({ name: "claude", env: { PATH: emptyPath }, home, platform: "linux" })).toBe(shim);
    expect(await findProgram({ name: "missing", env: { PATH: emptyPath }, home, platform: "linux" })).toBeNull();
  });
});

describe("findCodex", () => {
  it("finds codex only in the mise shims dir when PATH has nothing", async () => {
    const shim = await executable(join(home, ".local", "share", "mise", "shims", "codex"));
    const found = await findCodex({ env: { PATH: emptyPath }, home, platform: "linux" });
    expect(found).toBe(shim);
  });

  it("throws codex_not_found for a missing executablePath even when PATH has one", async () => {
    await executable(join(emptyPath, "codex"));
    const err = await findCodex({
      executablePath: join(root, "missing", "codex"),
      env: { PATH: emptyPath },
      home,
      platform: "linux",
    }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "codex_not_found", retryable: false });
  });

  it("skips a file that is not executable", async () => {
    const candidate = join(home, ".local", "bin", "codex");
    await mkdir(join(home, ".local", "bin"), { recursive: true });
    await writeFile(candidate, "not a program");
    await chmod(candidate, 0o644);
    const found = await findCodex({ env: { PATH: emptyPath }, home, platform: "linux" }).catch((e: unknown) => e);
    expect(found).not.toBe(candidate);
  });
});
