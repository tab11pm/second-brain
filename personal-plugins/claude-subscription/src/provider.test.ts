import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SbError, type PluginContext, type ProviderConfig } from "@second-brain/plugin-sdk";
import { createClaudeProvider } from "./index";

const FAKE = fileURLToPath(new URL("../testing/fake-claude.mjs", import.meta.url));
const SCHEMA = { type: "object", $schema: "https://json-schema.org/draft/2020-12/schema", properties: { cards: { type: "array" } }, required: ["cards"] };
const REQ = { system: "Системный промпт", user: "Пользовательский ввод", jsonSchema: SCHEMA };
const CFG: ProviderConfig = { baseUrl: "", model: "", apiKey: "", timeoutMs: 5000, maxInputChars: 40_000 };
const ctx = {} as PluginContext;
const signal = () => new AbortController().signal;

interface Call {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  cwdEntries: string[];
  stdin?: string;
  schema?: unknown;
  system?: string;
}

// A fresh temp HOME, config dir and bin dir; the real PATH is not used except for node itself.
async function fakeClaude(mode: string, o: { auth?: string; env?: Record<string, string> } = {}) {
  const root = await mkdtemp(join(tmpdir(), "claude-provider-test-"));
  const home = join(root, "home");
  const config = join(root, "claude-config");
  const bin = join(root, "bin");
  await mkdir(home);
  await mkdir(config);
  await mkdir(bin);
  const file = join(bin, "claude");
  await writeFile(file, `#!/usr/bin/env node\n${await readFile(FAKE, "utf8")}`);
  await chmod(file, 0o755);
  await writeFile(join(bin, "package.json"), '{"type":"module"}');
  await writeFile(join(bin, "mode.txt"), mode);
  await writeFile(join(bin, "auth.txt"), o.auth ?? "ok");
  const env = { PATH: dirname(process.execPath), HOME: home, CLAUDE_CONFIG_DIR: config, ...o.env };
  const provider = createClaudeProvider({ env, home, platform: "linux" }).llmProvider;
  if (!provider) throw new Error("claude-subscription has no llmProvider");
  const calls = async (): Promise<Call[]> => {
    if (!existsSync(join(bin, "calls.jsonl"))) return [];
    const lines = (await readFile(join(bin, "calls.jsonl"), "utf8")).split("\n").filter(Boolean);
    return lines.map((l) => JSON.parse(l) as Call);
  };
  return {
    provider,
    bin,
    config,
    cfg: { ...CFG, executablePath: file },
    calls,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

async function errorOf(promise: Promise<unknown>): Promise<SbError> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => {
      if (!(e instanceof SbError)) throw e;
      return e;
    },
  );
}

// A zombie counts as dead; without /proc we cannot tell, so a live pid counts as alive.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return true;
  }
}

const EXPECTED_ARGS = (systemFile: unknown) => [
  "-p", "--output-format", "stream-json", "--verbose",
  "--json-schema", JSON.stringify({ type: "object", properties: { cards: { type: "array" } }, required: ["cards"] }),
  "--tools", "", "--safe-mode", "--strict-mcp-config", "--setting-sources", "",
  "--disable-slash-commands", "--no-session-persistence", "--no-chrome", "--effort", "low",
  "--system-prompt-file", systemFile,
];

describe.skipIf(process.platform === "win32")("claude-subscription provider", () => {
  it("declares the claude program, no key, and the first-save defaults", () => {
    const provider = createClaudeProvider({ env: {}, home: "/h", platform: "linux" }).llmProvider!;
    expect(provider).toMatchObject({ auth: "none", executable: "claude", defaults: { timeoutMs: 300_000, maxInputChars: 40_000 } });
  });

  it("runs the exact argument list, the user text on stdin only, and sums the usage", async () => {
    const f = await fakeClaude("ok");
    try {
      const result = await f.provider.generate!(ctx, f.cfg, REQ, signal());
      expect(result).toEqual({ output: { cards: [] }, usage: { inputTokens: 60, outputTokens: 5 } });
      const call = (await f.calls()).find((c) => c.argv[0] === "-p")!;
      const systemFile = call.argv.at(-1)!;
      expect(call.argv).toEqual(EXPECTED_ARGS(expect.any(String)));
      expect(call.argv.join("\n")).not.toContain(REQ.user);
      expect(call.argv.join("\n")).not.toContain(REQ.system);
      expect(call.stdin).toBe(REQ.user);
      expect(call.system).toBe(REQ.system);
      expect(call.schema).toEqual({ type: "object", properties: { cards: { type: "array" } }, required: ["cards"] });
      expect(call.cwdEntries).toEqual([]);
      expect(existsSync(call.cwd)).toBe(false);
      expect(existsSync(dirname(systemFile))).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("adds --model only when a model is set", async () => {
    const f = await fakeClaude("ok");
    try {
      await f.provider.generate!(ctx, { ...f.cfg, model: "opus" }, REQ, signal());
      const withModel = (await f.calls()).find((c) => c.argv[0] === "-p")!.argv;
      expect(withModel.slice(-2)).toEqual(["--model", "opus"]);
      await f.provider.generate!(ctx, f.cfg, REQ, signal());
      const without = (await f.calls()).filter((c) => c.argv[0] === "-p")[1]!.argv;
      expect(without).not.toContain("--model");
    } finally {
      await f.cleanup();
    }
  });

  it("the child gets no API key, auth token, base URL, Claude Code or cloud variable, even when the parent has them", async () => {
    const f = await fakeClaude("ok", {
      env: {
        ANTHROPIC_API_KEY: "sk-ant-x",
        ANTHROPIC_AUTH_TOKEN: "tok",
        ANTHROPIC_BASE_URL: "https://proxy.example",
        CLAUDE_CODE_USE_BEDROCK: "1",
        CLAUDE_CODE_OAUTH_TOKEN: "oauth",
        CLAUDECODE: "1",
        AWS_ACCESS_KEY_ID: "AKIA",
        OPENAI_API_KEY: "sk-o",
        SECRET: "z",
      },
    });
    try {
      await f.provider.generate!(ctx, f.cfg, REQ, signal());
      for (const call of await f.calls()) {
        for (const key of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE", "AWS_ACCESS_KEY_ID", "OPENAI_API_KEY", "SECRET"]) {
          expect(call.env).not.toHaveProperty(key);
        }
        expect(call.env.CLAUDE_CONFIG_DIR).toBe(f.config);
      }
    } finally {
      await f.cleanup();
    }
  });

  it.each([[undefined], ["0"], [""]])("the run always gets CLAUDE_CODE_DISABLE_ATTACHMENTS=1, whatever the parent sets (%j)", async (parent) => {
    const f = await fakeClaude("ok", { env: parent === undefined ? {} : { CLAUDE_CODE_DISABLE_ATTACHMENTS: parent } });
    try {
      await f.provider.generate!(ctx, f.cfg, REQ, signal());
      const call = (await f.calls()).find((c) => c.argv[0] === "-p")!;
      expect(call.env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe("1");
      expect(Object.keys(call.env).filter((k) => k.startsWith("CLAUDE_CODE_") && k !== "CLAUDE_CODE_DISABLE_ATTACHMENTS")).toEqual([]);
    } finally {
      await f.cleanup();
    }
  });

  it("reads the JSON of the result text when there is no structured_output", async () => {
    const f = await fakeClaude("result-json");
    try {
      expect(await f.provider.generate!(ctx, f.cfg, REQ, signal())).toMatchObject({ output: { cards: [] } });
    } finally {
      await f.cleanup();
    }
  });

  it("accepts a StructuredOutput tool call and skips noise lines around the events", async () => {
    const f = await fakeClaude("structured-tool");
    const g = await fakeClaude("noise");
    try {
      expect(await f.provider.generate!(ctx, f.cfg, REQ, signal())).toMatchObject({ output: { cards: [] } });
      expect(await g.provider.generate!(ctx, g.cfg, REQ, signal())).toMatchObject({ output: { cards: [] } });
    } finally {
      await f.cleanup();
      await g.cleanup();
    }
  });

  it.each([
    ["not-json", "invalid_output", { reason: "not_json" }],
    ["empty", "invalid_output", { reason: "no_answer" }],
    ["silent", "invalid_output", { reason: "no_answer" }],
    ["broken-json", "invalid_output", { reason: "stream" }],
    ["flood", "invalid_output", { reason: "too_large" }],
    ["no-init", "unsafe_output", undefined],
    ["extra-tool", "unsafe_output", undefined],
    ["mcp", "unsafe_output", undefined],
    ["foreign-tool", "unsafe_output", undefined],
    ["api-key-init", "cli_api_key_login", undefined],
    ["auth-error", "cli_not_logged_in", undefined],
    ["rate-limit", "quota_exceeded", undefined],
    ["limit-text", "quota_exceeded", undefined],
    ["success-with-error", "quota_exceeded", undefined],
    ["model-not-found", "provider_unavailable", undefined],
    ["overloaded", "provider_unavailable", undefined],
    ["unknown-option", "cli_outdated", undefined],
  ])("mode %s fails with %s", async (mode, code, details) => {
    const f = await fakeClaude(mode);
    try {
      const err = await errorOf(f.provider.generate!(ctx, f.cfg, REQ, signal()));
      expect(err).toMatchObject({ code, ...(details ? { details } : {}) });
      expect(err.message).not.toMatch(/Claude|Codex|Bash|StructuredOutput/);
    } finally {
      await f.cleanup();
    }
  });

  it("a failed run leaves the login check to run again next time", async () => {
    const f = await fakeClaude("auth-error");
    try {
      await errorOf(f.provider.generate!(ctx, f.cfg, REQ, signal()));
      await errorOf(f.provider.generate!(ctx, f.cfg, REQ, signal()));
      expect((await f.calls()).filter((c) => c.argv[0] === "auth")).toHaveLength(2);
    } finally {
      await f.cleanup();
    }
  });

  it("the login check runs once while the runs succeed", async () => {
    const f = await fakeClaude("ok");
    try {
      await f.provider.generate!(ctx, f.cfg, REQ, signal());
      await f.provider.generate!(ctx, f.cfg, REQ, signal());
      const argv = (await f.calls()).map((c) => c.argv[0]);
      expect(argv.filter((a) => a === "auth")).toHaveLength(1);
      expect(argv.filter((a) => a === "-p")).toHaveLength(2);
    } finally {
      await f.cleanup();
    }
  });

  it.each([
    ["ok", undefined],
    ["logged-out", "cli_not_logged_in"],
    ["api-key", "cli_api_key_login"],
    ["bedrock", "cli_api_key_login"],
    ["garbage", "cli_api_key_login"],
  ])("auth status %s gives %s and -p is never started by the check", async (auth, code) => {
    const f = await fakeClaude("ok", { auth });
    try {
      const run = f.provider.generate!(ctx, f.cfg, REQ, signal());
      if (code === undefined) {
        await run;
      } else {
        expect(await errorOf(run)).toMatchObject({ code });
      }
      const calls = await f.calls();
      expect(calls[0]!.argv).toEqual(["auth", "status"]);
      if (code !== undefined) expect(calls.some((c) => c.argv[0] === "-p")).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("testConnection runs --version and the login check, never -p", async () => {
    const f = await fakeClaude("ok");
    try {
      await f.provider.testConnection!(ctx, f.cfg, signal());
      expect((await f.calls()).map((c) => c.argv)).toEqual([["--version"], ["auth", "status"]]);
    } finally {
      await f.cleanup();
    }
  });

  it("testConnection reports a logged-out program with its own code", async () => {
    const f = await fakeClaude("ok", { auth: "logged-out" });
    try {
      expect(await errorOf(f.provider.testConnection!(ctx, f.cfg, signal()))).toMatchObject({ code: "cli_not_logged_in" });
    } finally {
      await f.cleanup();
    }
  });

  it("lists the four fixed aliases without starting any program", async () => {
    const f = await fakeClaude("ok");
    try {
      const models = await f.provider.listModels!(ctx, { ...f.cfg, executablePath: join(f.bin, "missing") }, signal());
      expect(models).toEqual([
        { id: "haiku", name: "Claude Haiku" },
        { id: "sonnet", name: "Claude Sonnet" },
        { id: "opus", name: "Claude Opus" },
        { id: "fable", name: "Claude Fable" },
      ]);
      expect(await f.calls()).toEqual([]);
    } finally {
      await f.cleanup();
    }
  });

  it("a missing program is cli_not_found, and nothing runs", async () => {
    const f = await fakeClaude("ok");
    try {
      const cfg = { ...f.cfg, executablePath: join(f.bin, "missing", "claude") };
      expect(await errorOf(f.provider.generate!(ctx, cfg, REQ, signal()))).toMatchObject({ code: "cli_not_found", retryable: false });
      expect(await f.calls()).toEqual([]);
    } finally {
      await f.cleanup();
    }
  });

  it("with no program on PATH the Codex-named failure becomes cli_not_found", async () => {
    const root = await mkdtemp(join(tmpdir(), "claude-provider-empty-"));
    try {
      const provider = createClaudeProvider({ env: { PATH: root, HOME: root }, home: root, platform: "linux" }).llmProvider!;
      const err = await errorOf(provider.testConnection!(ctx, CFG, signal()));
      expect(err.code).toBe("cli_not_found");
      expect(JSON.stringify(err)).not.toMatch(/codex/i);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("the quota error is retryable", async () => {
    const f = await fakeClaude("rate-limit");
    try {
      expect(await errorOf(f.provider.generate!(ctx, f.cfg, REQ, signal()))).toMatchObject({ code: "quota_exceeded", retryable: true });
    } finally {
      await f.cleanup();
    }
  });

  it("a timeout kills the program and its children", async () => {
    const f = await fakeClaude("hang");
    try {
      const err = await errorOf(f.provider.generate!(ctx, { ...f.cfg, timeoutMs: 1500 }, REQ, signal()));
      expect(err).toMatchObject({ code: "timeout", retryable: true });
      const pids = JSON.parse(`[${(await readFile(join(f.bin, "pids.jsonl"), "utf8")).trim().split("\n").join(",")}]`) as { parent: number; child: number }[];
      expect(pids).toHaveLength(1);
      expect(alive(pids[0]!.parent)).toBe(false);
      expect(alive(pids[0]!.child)).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("an abort kills the program and its children", async () => {
    const f = await fakeClaude("hang");
    try {
      const controller = new AbortController();
      const run = f.provider.generate!(ctx, f.cfg, REQ, controller.signal);
      await new Promise((r) => setTimeout(r, 1200));
      controller.abort();
      // The abort reason itself is the rejection, not an SbError.
      expect(await run.then(() => null, (e: unknown) => e)).toMatchObject({ name: "AbortError" });
      const pids = JSON.parse(`[${(await readFile(join(f.bin, "pids.jsonl"), "utf8")).trim().split("\n").join(",")}]`) as { parent: number; child: number }[];
      expect(alive(pids[0]!.parent)).toBe(false);
      expect(alive(pids[0]!.child)).toBe(false);
    } finally {
      await f.cleanup();
    }
  });
});

describe("claude-subscription: the error texts of the user", () => {
  it("the quota text names no provider", async () => {
    const f = await fakeClaude("rate-limit");
    try {
      expect((await errorOf(f.provider.generate!(ctx, f.cfg, REQ, signal()))).message).toBe("Лимит подписки исчерпан.");
    } finally {
      await f.cleanup();
    }
  });
});
