import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { LlmProviderCapability, ModelOption, PluginContext, PluginManifest, PluginModule, ProviderConfig } from "@second-brain/plugin-sdk";
// The Codex plugin's process runner and finder are shared; its codes are mapped by neutralError.
import { childEnv, findProgram, searchDirs } from "../../../plugins/codex-provider/src/find";
import { runCodex } from "../../../plugins/codex-provider/src/run";
import { cliError, createEventReader, failureFromStderr, neutralError } from "./events";

const manifest: PluginManifest = {
  id: "claude-subscription",
  name: "Claude (подписка, личный плагин)",
  version: "0.1.0",
  apiVersionRange: "^1.2.0",
  description: "Карточки создаёт установленный Claude Code CLI со входом по подписке. Личный плагин: не входит в приложение.",
  author: "Личный плагин",
  license: "UNLICENSED",
  capabilities: ["llm-provider"],
  entries: { backend: "backend.js" },
};

// The CLI has no model list command, so the aliases it accepts are fixed.
const MODELS: ModelOption[] = [
  { id: "haiku", name: "Claude Haiku" },
  { id: "sonnet", name: "Claude Sonnet" },
  { id: "opus", name: "Claude Opus" },
  { id: "fable", name: "Claude Fable" },
];

export interface ClaudeProviderOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
}

export function createClaudeProvider(o: ClaudeProviderOptions = {}): PluginModule {
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  const platform = o.platform ?? process.platform;
  // Set after a successful login check; cleared after any failure so the next call checks again.
  let loggedIn = false;

  // A fresh 0700 dir for each call; always removed, also after abort or timeout.
  async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "sb-claude-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function launch(cfg: ProviderConfig): Promise<{ file: string; env: NodeJS.ProcessEnv }> {
    const file = await findProgram({ name: "claude", executablePath: cfg.executablePath, env, home, platform });
    if (file === null) throw cliError("cli_not_found");
    // The program's own dir comes first: an npm-installed CLI needs the node beside it.
    const runEnv = childEnv(env, [dirname(file), ...searchDirs(env, home)]);
    if (env.CLAUDE_CONFIG_DIR) runEnv.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR;
    // Without this the CLI reads local files named as @path in the chat text and sends their contents to the model.
    runEnv.CLAUDE_CODE_DISABLE_ATTACHMENTS = "1";
    return { file, env: runEnv };
  }

  const runCli = (o: Parameters<typeof runCodex>[0]) =>
    runCodex(o).catch((e: unknown) => {
      throw neutralError(e);
    });

  async function checkLogin(file: string, runEnv: NodeJS.ProcessEnv, cfg: ProviderConfig, signal: AbortSignal): Promise<void> {
    const res = await withTempDir((cwd) => runCli({ file, args: ["auth", "status"], cwd, env: runEnv, signal, timeoutMs: cfg.timeoutMs }));
    const body = parseStatus(res.stdout);
    if (res.code !== 0 || body?.loggedIn === false) throw cliError("cli_not_logged_in");
    // Fail closed: only the subscription lets a run start, because a wrong guess spends money.
    if (body?.loggedIn !== true || body.authMethod !== "claude.ai" || body.apiProvider !== "firstParty") {
      throw cliError("cli_api_key_login");
    }
  }

  const llmProvider: LlmProviderCapability = {
    auth: "none",
    executable: "claude",
    defaults: { timeoutMs: 300_000, maxInputChars: 40_000 },

    async testConnection(_ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal) {
      const { file, env: runEnv } = await launch(cfg);
      await withTempDir(async (cwd) => {
        const res = await runCli({ file, args: ["--version"], cwd, env: runEnv, signal, timeoutMs: cfg.timeoutMs });
        if (res.code !== 0) throw failureFromStderr(res.stderrTail);
      });
      await checkLogin(file, runEnv, cfg, signal);
    },

    async listModels(): Promise<ModelOption[]> {
      return MODELS.map((m) => ({ ...m }));
    },

    async generate(_ctx: PluginContext, cfg: ProviderConfig, req: { system: string; user: string; jsonSchema: object }, signal: AbortSignal) {
      try {
        const { file, env: runEnv } = await launch(cfg);
        if (!loggedIn) {
          await checkLogin(file, runEnv, cfg, signal);
          loggedIn = true;
        }
        const result = await withTempDir(async (dir) => {
          const work = join(dir, "work");
          const systemFile = join(dir, "system.txt");
          await mkdir(work);
          await writeFile(systemFile, req.system, { mode: 0o600 });
          // The schema goes in argv as is; the $schema marker is not part of the request.
          const schema: Record<string, unknown> = { ...req.jsonSchema };
          delete schema.$schema;
          const args = [
            "-p", "--output-format", "stream-json", "--verbose",
            "--json-schema", JSON.stringify(schema),
            "--tools", "", "--safe-mode", "--strict-mcp-config", "--setting-sources", "",
            "--disable-slash-commands", "--no-session-persistence", "--no-chrome",
            // Cards are simple extraction; long reasoning only costs time.
            "--effort", "low",
            "--system-prompt-file", systemFile,
          ];
          if (cfg.model) args.push("--model", cfg.model);
          const reader = createEventReader();
          const run = await runCli({
            file,
            args,
            cwd: work,
            env: runEnv,
            stdin: req.user,
            signal,
            timeoutMs: cfg.timeoutMs,
            onLine: (line) => reader.push(line),
          });
          if (run.code !== 0) throw failureFromStderr(run.stderrTail);
          return reader.finish();
        });
        return { output: result.output, usage: result.usage };
      } catch (e) {
        loggedIn = false;
        throw e;
      }
    },
  };

  return { manifest, llmProvider };
}

function parseStatus(stdout: string): Record<string, unknown> | null {
  try {
    const body: unknown = JSON.parse(stdout);
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export default createClaudeProvider();
