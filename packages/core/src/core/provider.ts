import {
  SbError,
  type LlmProviderCapability,
  type PluginContext,
  type PluginModule,
  type ProviderConfig,
  type ProviderSettingsInput,
} from "@second-brain/plugin-sdk";
import { DEFAULT_MAX_INPUT_CHARS } from "../import/import-session";
import type { Repository } from "../repository";
import type { SettingRow, UsageRow } from "../rows";

export interface EnabledEntry {
  id: string;
  module: PluginModule;
  ctx: PluginContext;
}

export interface ActiveProvider {
  provider: LlmProviderCapability;
  ctx: PluginContext;
  config: ProviderConfig;
}

// Null until the provider is enabled and has what its auth needs in memory (providerConfigured).
export function resolveProvider(
  row: ProviderSettingsRow | undefined,
  entry: EnabledEntry | undefined,
  apiKey: string | null,
): ActiveProvider | null {
  const provider = entry?.module.llmProvider;
  if (!entry || !provider || !row) return null;
  const shared = { timeoutMs: row.timeoutMs, maxInputChars: row.maxInputChars, executablePath: row.executablePath };
  if (provider.auth === "none") {
    // A row saved for another provider must not configure this one.
    if (row.pluginId !== entry.id) return null;
    return { provider, ctx: entry.ctx, config: { ...shared, baseUrl: row.baseUrl, model: row.model, apiKey: "" } };
  }
  if (!row.baseUrl || !row.model || !apiKey) return null;
  return { provider, ctx: entry.ctx, config: { ...shared, baseUrl: row.baseUrl, model: row.model, apiKey } };
}

// Stored under settings "provider" (the active one) and "provider:<id>" (each provider's last row). The key is not part of it (LLM-07).
export type ProviderSettingsRow = Omit<ProviderSettingsInput, "apiKey" | "pluginId" | "executablePath" | "parallelRequests"> & {
  pluginId: string;
  executablePath: string;
  parallelRequests: number;
};

export const PROVIDER_DEFAULTS: ProviderSettingsRow = {
  pluginId: "",
  executablePath: "",
  baseUrl: "",
  model: "",
  timeoutMs: 30_000,
  maxInputChars: DEFAULT_MAX_INPUT_CHARS,
  parallelRequests: 3,
  tokenLimit: null,
  tariff: null,
};

export const providerRowId = (pluginId: string) => `provider:${pluginId}`;

export async function readProviderRow(repo: Repository, id = "provider"): Promise<ProviderSettingsRow | undefined> {
  const row = await repo.read((tx) => tx.get("settings", id));
  return row?.value as ProviderSettingsRow | undefined;
}

// The plugin whose key is in the secrets store; null when none is recorded yet.
export async function readKeyOwner(repo: Repository): Promise<string | null> {
  const row = await repo.read((tx) => tx.get("settings", "providerKeyOwner"));
  return (row?.value as string | undefined) ?? null;
}

// A backup or snapshot may come from another machine, where the stored path is not ours to run.
export function withoutExecutablePath(row: SettingRow): SettingRow {
  if (row.id !== "provider" && !row.id.startsWith("provider:")) return row;
  return { ...row, value: { ...(row.value as object), executablePath: "" } };
}

// The stored path is later run as a child process, so only the provider's own program is accepted.
export function validExecutablePath(executablePath: string, executable: string | undefined): boolean {
  if (executablePath === "") return true;
  if (executable === undefined || !EXECUTABLE_NAME.test(executable)) return false;
  const fileName = executablePath.split(/[\\/]/).pop();
  return ABSOLUTE_PATH.test(executablePath) && (fileName === executable || fileName === `${executable}.exe`);
}

// The settings come from the UI, so they are checked here before anything is stored.
export function validateProviderSettings(s: ProviderSettingsInput, auth: "api-key" | "none", executable: string | undefined): void {
  const ok =
    (auth === "none" || (s.baseUrl.trim() !== "" && s.model.trim() !== "")) &&
    Number.isFinite(s.timeoutMs) &&
    s.timeoutMs > 0 &&
    Number.isFinite(s.maxInputChars) &&
    s.maxInputChars >= 200 &&
    (s.parallelRequests === undefined || (Number.isInteger(s.parallelRequests) && s.parallelRequests >= 1 && s.parallelRequests <= 10)) &&
    (s.tokenLimit === null || (Number.isFinite(s.tokenLimit) && s.tokenLimit > 0)) &&
    validExecutablePath(s.executablePath ?? "", executable);
  if (!ok) throw new SbError({ code: "invalid_settings", message: "Настройки провайдера некорректны", retryable: false });
}

const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/]|\\\\)/;
// Names with other characters are not programs we can match, so they count as no executable.
const EXECUTABLE_NAME = /^[a-z0-9._-]+$/i;

// Built field by field so the key can never end up in the stored row.
export function toProviderRow(s: ProviderSettingsInput, pluginId: string): ProviderSettingsRow {
  return {
    pluginId,
    baseUrl: s.baseUrl,
    model: s.model,
    executablePath: s.executablePath ?? "",
    timeoutMs: s.timeoutMs,
    maxInputChars: s.maxInputChars,
    // A save from a client that predates this field has none, so the default is stored.
    parallelRequests: s.parallelRequests ?? PROVIDER_DEFAULTS.parallelRequests,
    tokenLimit: s.tokenLimit,
    tariff: s.tariff,
  };
}

// LLM-06: the budget stops new requests; requests already running may pass the limit.
export function budgetExhausted(row: ProviderSettingsRow | undefined, usage: UsageRow[]): boolean {
  const limit = row?.tokenLimit ?? null;
  if (limit === null) return false;
  return usage.reduce((sum, u) => sum + u.inputTokens + u.outputTokens, 0) >= limit;
}
