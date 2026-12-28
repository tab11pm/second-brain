import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SbError, type PluginContext, type ProviderConfig } from "@second-brain/plugin-sdk";
import { createCodexProvider } from "./index";
import { toStrictSchema } from "./schema";

const FAKE = fileURLToPath(new URL("../testing/fake-codex.mjs", import.meta.url));
const REQ = {
  system: "Системный промпт",
  user: "Пользовательский ввод",
  jsonSchema: { type: "object", properties: { cards: { type: "array" }, note: { type: "string" } }, required: ["cards"] },
};
const CFG: ProviderConfig = { baseUrl: "", model: "", apiKey: "", timeoutMs: 5000, maxInputChars: 40_000 };
const ctx = {} as PluginContext;

interface Call {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  cwdEntries: string[];
  stdin?: string;
  schema?: unknown;
}

// A fresh temp HOME and bin dir; the real PATH is not used except for node itself.
async function fakeCodex(mode: string, extraEnv: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), "codex-provider-test-"));
  const home = join(root, "home");
  const bin = join(root, "bin");
  await mkdir(home);
  await mkdir(bin);
  const file = join(bin, "codex");
  await writeFile(file, `#!/usr/bin/env node\n${await readFile(FAKE, "utf8")}`);
  await chmod(file, 0o755);
  await writeFile(join(bin, "package.json"), '{"type":"module"}');
  const setMode = (m: string) => writeFile(join(bin, "mode.txt"), m);
  await setMode(mode);
  const env = { PATH: dirname(process.execPath), HOME: home, CODEX_HOME: join(home, ".codex"), ...extraEnv };
  const provider = createCodexProvider({ env, home, platform: "linux" }).llmProvider;
  if (!provider) throw new Error("codex-provider has no llmProvider");
  const calls = async (): Promise<Call[]> => {
    if (!existsSync(join(bin, "calls.jsonl"))) return [];
    const lines = (await readFile(join(bin, "calls.jsonl"), "utf8")).split("\n").filter(Boolean);
    return lines.map((l) => JSON.parse(l) as Call);
  };
  return {
    provider,
    bin,
    cfg: { ...CFG, executablePath: file },
    calls,
    setMode,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: unknown) => e,
  );
}

async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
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

const sbCode = (e: unknown) => (e instanceof SbError ? e.code : undefined);

describe.skipIf(process.platform === "win32")("codex provider", () => {
  it("generate runs isolated and returns cards and usage", async () => {
    const f = await fakeCodex("ok", { OPENAI_API_KEY: "sk-x", CODEX_API_KEY: "sk-y", SECRET: "z" });
    try {
      const result = await f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal);
      expect(result).toEqual({ output: { cards: [] }, usage: { inputTokens: 13031, outputTokens: 192 } });
      const call = (await f.calls()).find((c) => c.argv[0] === "exec")!;
      expect(call.argv).toEqual(
        expect.arrayContaining(["--ephemeral", "--ignore-user-config", "--ignore-rules", "read-only", "shell_tool", "unified_exec", "-c", 'model_reasoning_effort="low"']),
      );
      expect(call.argv.join(" ")).not.toContain(REQ.user);
      expect(call.argv.at(-1)).toBe("-");
      expect(call.stdin).toBe(`${REQ.system}\n\n${REQ.user}`);
      expect(call.schema).toEqual(toStrictSchema(REQ.jsonSchema));
      expect(call.cwdEntries).toEqual([]);
      expect(call.env).not.toHaveProperty("OPENAI_API_KEY");
      expect(call.env).not.toHaveProperty("CODEX_API_KEY");
      expect(call.env).not.toHaveProperty("SECRET");
      expect(existsSync(call.cwd)).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("adds -m only when a model is set", async () => {
    const f = await fakeCodex("ok");
    try {
      const signal = new AbortController().signal;
      await f.provider!.generate(ctx, f.cfg, REQ, signal);
      await f.provider!.generate(ctx, { ...f.cfg, model: "demo-model" }, REQ, signal);
      const [noModel, withModel] = (await f.calls()).filter((c) => c.argv[0] === "exec");
      expect(noModel!.argv).not.toContain("-m");
      expect(withModel!.argv.slice(-3)).toEqual(["-m", "demo-model", "-"]);
    } finally {
      await f.cleanup();
    }
  });

  it("maps a tool call in the stream to unsafe_output and never retries it", async () => {
    const f = await fakeCodex("tool");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "unsafe_output", retryable: false });
    } finally {
      await f.cleanup();
    }
  });

  it("uses the remembered error event when the exit is nonzero without turn.failed", async () => {
    const f = await fakeCodex("error-exit");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "quota_exceeded", retryable: true });
    } finally {
      await f.cleanup();
    }
  });

  it("fails closed on a login answer that is neither ChatGPT nor an API key", async () => {
    const f = await fakeCodex("login-unknown");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "codex_not_logged_in", retryable: false });
      expect((await f.calls()).some((c) => c.argv[0] === "exec")).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("starts the child PATH with the directory of the executable", async () => {
    const f = await fakeCodex("ok");
    try {
      await f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal);
      const call = (await f.calls()).find((c) => c.argv[0] === "exec")!;
      expect(call.env.PATH?.split(delimiter)[0]).toBe(f.bin);
    } finally {
      await f.cleanup();
    }
  });

  it("maps a quota failure to quota_exceeded", async () => {
    const f = await fakeCodex("quota");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "quota_exceeded", retryable: true });
    } finally {
      await f.cleanup();
    }
  });

  it("refuses when the login is missing and never runs exec", async () => {
    const f = await fakeCodex("logged-out");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "codex_not_logged_in", retryable: false });
      expect((await f.calls()).some((c) => c.argv[0] === "exec")).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("refuses an API-key login and never runs exec", async () => {
    const f = await fakeCodex("api-key");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "codex_api_key_login", retryable: false });
      expect((await f.calls()).some((c) => c.argv[0] === "exec")).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("says update Codex when the CLI rejects an argument", async () => {
    const f = await fakeCodex("old-cli");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "codex_outdated", retryable: false });
    } finally {
      await f.cleanup();
    }
  });

  it("kills the process group on abort, removes the temp dir and rethrows the abort", async () => {
    const f = await fakeCodex("hang");
    try {
      const controller = new AbortController();
      const pending = f.provider!.generate(ctx, f.cfg, REQ, controller.signal);
      await waitFor(() => existsSync(join(f.bin, "pids.json")));
      controller.abort();
      const err = await errorOf(pending);
      expect(sbCode(err)).toBeUndefined();
      expect((err as Error).name).toBe("AbortError");
      const pids = JSON.parse(await readFile(join(f.bin, "pids.json"), "utf8")) as { parent: number; child: number };
      expect(alive(pids.parent)).toBe(false);
      expect(alive(pids.child)).toBe(false);
      const call = (await f.calls()).find((c) => c.argv[0] === "exec")!;
      expect(existsSync(dirname(call.cwd))).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("kills the process group on timeout and removes the temp dir", async () => {
    const f = await fakeCodex("hang");
    try {
      // Login runs with the same timeout, so it needs more than the 200 ms of the plan.
      const err = await errorOf(f.provider!.generate(ctx, { ...f.cfg, timeoutMs: 1000 }, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "timeout", retryable: true });
      const pids = JSON.parse(await readFile(join(f.bin, "pids.json"), "utf8")) as { parent: number; child: number };
      expect(alive(pids.parent)).toBe(false);
      expect(alive(pids.child)).toBe(false);
      const call = (await f.calls()).find((c) => c.argv[0] === "exec")!;
      expect(existsSync(dirname(call.cwd))).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("testConnection runs --version and login status, never exec", async () => {
    const f = await fakeCodex("ok");
    try {
      await f.provider!.testConnection(ctx, f.cfg, new AbortController().signal);
      const argvs = (await f.calls()).map((c) => c.argv);
      expect(argvs).toEqual(expect.arrayContaining([["--version"], ["login", "status"]]));
      expect(argvs.some((a) => a[0] === "exec")).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("reads a Cyrillic line split inside a multi-byte character", async () => {
    const f = await fakeCodex("split");
    try {
      const result = await f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal);
      expect(result.output).toEqual({ cards: [], note: "Кириллица" });
    } finally {
      await f.cleanup();
    }
  });

  it("drops optional nulls with the original schema", async () => {
    const f = await fakeCodex("nulls");
    try {
      const result = await f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal);
      expect(result.output).toEqual({ cards: [] });
    } finally {
      await f.cleanup();
    }
  });

  it("skips wrapper noise and reads a fenced final answer", async () => {
    const f = await fakeCodex("noise");
    try {
      const result = await f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal);
      expect(result.output).toEqual({ cards: [] });
    } finally {
      await f.cleanup();
    }
  });

  it("gives invalid_output with reason no_answer when no agent message arrives", async () => {
    const f = await fakeCodex("silent");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "no_answer" } });
    } finally {
      await f.cleanup();
    }
  });

  it("gives invalid_output when the answer is not JSON", async () => {
    const f = await fakeCodex("badjson");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "not_json" } });
    } finally {
      await f.cleanup();
    }
  });

  it("gives invalid_output with reason too_large for stdout over 8 MiB", async () => {
    const f = await fakeCodex("flood");
    try {
      const err = await errorOf(f.provider!.generate(ctx, f.cfg, REQ, new AbortController().signal));
      expect(err).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "too_large" } });
    } finally {
      await f.cleanup();
    }
  });

  it("runs the login check once, reuses it, and runs it again after a failure", async () => {
    const f = await fakeCodex("ok");
    try {
      const signal = new AbortController().signal;
      const logins = async () => (await f.calls()).filter((c) => c.argv[0] === "login").length;
      await f.provider!.generate(ctx, f.cfg, REQ, signal);
      await f.provider!.generate(ctx, f.cfg, REQ, signal);
      expect(await logins()).toBe(1);
      await f.setMode("quota");
      await errorOf(f.provider!.generate(ctx, f.cfg, REQ, signal));
      await f.setMode("ok");
      await f.provider!.generate(ctx, f.cfg, REQ, signal);
      expect(await logins()).toBe(2);
    } finally {
      await f.cleanup();
    }
  });
});

describe.skipIf(process.platform === "win32")("codex provider: model list", () => {
  // A listed model without a priority is kept and comes last.
  const LISTED = [
    { id: "gpt-a", name: "gpt-a" },
    { id: "gpt-b", name: "GPT B" },
    { id: "no-priority", name: "no-priority" },
  ];
  const signal = () => new AbortController().signal;

  it("lists the visible models by priority, a model without priority last, with `debug models` and never runs exec", async () => {
    const f = await fakeCodex("ok");
    try {
      expect(await f.provider!.listModels!(ctx, f.cfg, signal())).toEqual(LISTED);
      expect((await f.calls()).map((c) => c.argv)).toEqual([["debug", "models"]]);
    } finally {
      await f.cleanup();
    }
  });

  it("tries the bundled list once when the plain command fails", async () => {
    const f = await fakeCodex("models-plain-fails");
    try {
      expect(await f.provider!.listModels!(ctx, f.cfg, signal())).toEqual(LISTED);
      expect((await f.calls()).map((c) => c.argv)).toEqual([
        ["debug", "models"],
        ["debug", "models", "--bundled"],
      ]);
    } finally {
      await f.cleanup();
    }
  });

  it("fails with invalid_output when both lists are unreadable", async () => {
    const f = await fakeCodex("models-invalid");
    try {
      const err = await errorOf(f.provider!.listModels!(ctx, f.cfg, signal()));
      expect(err).toMatchObject({ code: "invalid_output", retryable: true });
      expect(await f.calls()).toHaveLength(2);
    } finally {
      await f.cleanup();
    }
  });

  it("classifies the failure of the last attempt", async () => {
    const f = await fakeCodex("models-exit");
    try {
      const err = await errorOf(f.provider!.listModels!(ctx, f.cfg, signal()));
      expect(err).toMatchObject({ code: "quota_exceeded" });
      expect(await f.calls()).toHaveLength(2);
    } finally {
      await f.cleanup();
    }
  });

  it("does not fall back after a timeout", async () => {
    const f = await fakeCodex("models-hang");
    try {
      const err = await errorOf(f.provider!.listModels!(ctx, { ...f.cfg, timeoutMs: 500 }, signal()));
      expect(err).toMatchObject({ code: "timeout" });
      expect(await f.calls()).toHaveLength(1);
    } finally {
      await f.cleanup();
    }
  });

  it("does not fall back after an abort", async () => {
    const f = await fakeCodex("models-plain-fails");
    try {
      const controller = new AbortController();
      controller.abort();
      await errorOf(f.provider!.listModels!(ctx, f.cfg, controller.signal));
      expect((await f.calls()).some((c) => c.argv.includes("--bundled"))).toBe(false);
    } finally {
      await f.cleanup();
    }
  });

  it("caps the list output at 8 MiB", async () => {
    const f = await fakeCodex("models-flood");
    try {
      expect(await errorOf(f.provider!.listModels!(ctx, f.cfg, signal()))).toMatchObject({ code: "invalid_output" });
    } finally {
      await f.cleanup();
    }
  });

  it("a configured path that is not runnable is codex_not_found and nothing runs", async () => {
    const f = await fakeCodex("ok");
    try {
      const cfg = { ...f.cfg, executablePath: join(f.bin, "missing-codex") };
      expect(await errorOf(f.provider!.listModels!(ctx, cfg, signal()))).toMatchObject({ code: "codex_not_found" });
      expect(await f.calls()).toEqual([]);
    } finally {
      await f.cleanup();
    }
  });
});

describe("codex provider: executable", () => {
  it("declares codex as the program its path must name", () => {
    expect(createCodexProvider({ env: {}, home: "/h", platform: "linux" }).llmProvider?.executable).toBe("codex");
  });
});
