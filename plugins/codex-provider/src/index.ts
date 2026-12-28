import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  parseJsonAnswer,
  SbError,
  type LlmProviderCapability,
  type ModelOption,
  type PluginContext,
  type PluginManifest,
  type PluginModule,
  type ProviderConfig,
} from "@second-brain/plugin-sdk";
import { childEnv, findCodex, searchDirs } from "./find";
import { classifyFailure, codexError, createEventReader } from "./events";
import { runCodex } from "./run";
import { dropNulls, toStrictSchema } from "./schema";

const manifest: PluginManifest = {
  id: "codex-provider",
  name: "Codex (подписка ChatGPT)",
  version: "0.1.0",
  apiVersionRange: "^1.2.0",
  description: "Карточки создаёт установленный Codex CLI со входом через ChatGPT. Запускается отдельным процессом без shell; API-ключи не передаются.",
  author: "Second Brain",
  license: "MIT",
  capabilities: ["llm-provider"],
  entries: { backend: "src/index.ts" },
};

// Tools that a card run must never have; the --disable flags turn them off in Codex.
const DISABLED = [
  "shell_tool", "unified_exec", "apps", "plugins", "hooks", "browser_use", "computer_use", "image_generation", "multi_agent",
];

// `codex debug models` prints {"models": [...]}. Only the entries Codex lists are offered, in its priority order.
function parseModels(stdout: string): ModelOption[] {
  let body: { models?: unknown } | null;
  try {
    body = JSON.parse(stdout) as { models?: unknown } | null;
  } catch {
    throw codexError("invalid_output");
  }
  const models = body?.models;
  if (!Array.isArray(models)) throw codexError("invalid_output");
  const listed: { priority: number; model: ModelOption }[] = [];
  for (const entry of models) {
    if (typeof entry !== "object" || entry === null) continue;
    const { slug, display_name, visibility, priority } = entry as Record<string, unknown>;
    if (visibility !== "list" || typeof slug !== "string" || slug === "") continue;
    const name = typeof display_name === "string" && display_name !== "" ? display_name : slug;
    // A model without a numeric priority is kept and sorts last.
    listed.push({ priority: typeof priority === "number" ? priority : Number.POSITIVE_INFINITY, model: { id: slug, name } });
  }
  return listed.sort((a, b) => (a.priority < b.priority ? -1 : a.priority > b.priority ? 1 : 0)).map((l) => l.model);
}

export interface CodexProviderOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  platform?: NodeJS.Platform;
}

export function createCodexProvider(o: CodexProviderOptions = {}): PluginModule {
  const env = o.env ?? process.env;
  const home = o.home ?? homedir();
  const platform = o.platform ?? process.platform;
  // Set after a successful login check; cleared after any failure so the next call checks again.
  let loggedIn = false;

  // A fresh 0700 dir for each call; always removed, also after abort or timeout.
  async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), "sb-codex-"));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function launch(cfg: ProviderConfig): Promise<{ file: string; env: NodeJS.ProcessEnv }> {
    const file = await findCodex({ executablePath: cfg.executablePath, env, home, platform });
    // The executable's own dir comes first: an npm-installed codex needs the node beside it.
    return { file, env: childEnv(env, [dirname(file), ...searchDirs(env, home)]) };
  }

  async function checkLogin(file: string, childEnvVars: NodeJS.ProcessEnv, cfg: ProviderConfig, signal: AbortSignal): Promise<void> {
    const res = await withTempDir((cwd) =>
      runCodex({ file, args: ["login", "status"], cwd, env: childEnvVars, signal, timeoutMs: cfg.timeoutMs }),
    );
    // Fail closed: only a ChatGPT answer lets the run start, because a wrong guess spends money.
    if (res.code !== 0) throw codexError("codex_not_logged_in");
    const answer = res.stdout + res.stderrTail;
    if (/API key/i.test(answer)) throw codexError("codex_api_key_login");
    if (!/ChatGPT/.test(answer)) throw codexError("codex_not_logged_in");
  }

  const llmProvider: LlmProviderCapability = {
    auth: "none",
    executable: "codex",
    defaults: { timeoutMs: 300_000, maxInputChars: 40_000 },

    async testConnection(_ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal) {
      const { file, env: childEnvVars } = await launch(cfg);
      await withTempDir(async (cwd) => {
        const res = await runCodex({ file, args: ["--version"], cwd, env: childEnvVars, signal, timeoutMs: cfg.timeoutMs });
        if (res.code !== 0) throw classifyFailure(res.stderrTail);
      });
      await checkLogin(file, childEnvVars, cfg, signal);
    },

    async listModels(_ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal): Promise<ModelOption[]> {
      const { file, env: childEnvVars } = await launch(cfg);
      const read = async (args: string[]) => {
        const res = await withTempDir((cwd) => runCodex({ file, args, cwd, env: childEnvVars, signal, timeoutMs: cfg.timeoutMs }));
        if (res.code !== 0) throw classifyFailure(res.stderrTail);
        return parseModels(res.stdout);
      };
      try {
        return await read(["debug", "models"]);
      } catch (e) {
        // The plain list may fail on an older CLI; a timeout, an abort or a missing program is final.
        const final = signal.aborted || (e instanceof SbError && (e.code === "timeout" || e.code === "codex_not_found"));
        if (final) throw e;
        return read(["debug", "models", "--bundled"]);
      }
    },

    async generate(_ctx: PluginContext, cfg: ProviderConfig, req: { system: string; user: string; jsonSchema: object }, signal: AbortSignal) {
      try {
        const { file, env: childEnvVars } = await launch(cfg);
        if (!loggedIn) {
          await checkLogin(file, childEnvVars, cfg, signal);
          loggedIn = true;
        }
        const result = await withTempDir(async (dir) => {
          const work = join(dir, "work");
          const schemaFile = join(dir, "schema.json");
          await mkdir(work);
          await writeFile(schemaFile, JSON.stringify(toStrictSchema(req.jsonSchema)));
          const args = [
            "exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check",
            "-s", "read-only", "-C", work, "--output-schema", schemaFile, "--json",
            // Cards are simple extraction; long reasoning only costs time.
            "-c", 'model_reasoning_effort="low"',
          ];
          for (const feature of DISABLED) args.push("--disable", feature);
          if (cfg.model) args.push("-m", cfg.model);
          args.push("-");
          const reader = createEventReader();
          const run = await runCodex({
            file,
            args,
            cwd: work,
            env: childEnvVars,
            stdin: `${req.system}\n\n${req.user}`,
            signal,
            timeoutMs: cfg.timeoutMs,
            onLine: (line) => reader.push(line),
          });
          // A failed exit without turn.failed: the remembered error says why, the stderr tail is the fallback.
          if (run.code !== 0) throw classifyFailure(reader.failureText() || run.stderrTail);
          return reader.finish();
        });
        const parsed = parseJsonAnswer(result.text);
        if (parsed === undefined) throw codexError("invalid_output", { reason: "not_json" });
        return { output: dropNulls(parsed, req.jsonSchema), usage: result.usage };
      } catch (e) {
        loggedIn = false;
        throw e;
      }
    },
  };

  return { manifest, llmProvider };
}

export default createCodexProvider();
