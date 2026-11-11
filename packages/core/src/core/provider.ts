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
import type { UsageRow } from "../rows";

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

// Null until the provider is enabled and has a base URL, a model and a key in memory (providerConfigured).
export function resolveProvider(
  row: ProviderSettingsRow | undefined,
  entry: EnabledEntry | undefined,
  apiKey: string | null,
): ActiveProvider | null {
  const provider = entry?.module.llmProvider;
  if (!entry || !provider || !row?.baseUrl || !row.model || !apiKey) return null;
  return {
    provider,
    ctx: entry.ctx,
    config: { baseUrl: row.baseUrl, model: row.model, apiKey, timeoutMs: row.timeoutMs, maxInputChars: row.maxInputChars },
  };
}

// Stored under settings "provider". The key is not part of it (LLM-07).
export type ProviderSettingsRow = Omit<ProviderSettingsInput, "apiKey"> & { pluginId: string };

export const PROVIDER_DEFAULTS: ProviderSettingsRow = {
  pluginId: "",
  baseUrl: "",
  model: "",
  timeoutMs: 30_000,
  maxInputChars: DEFAULT_MAX_INPUT_CHARS,
  tokenLimit: null,
  tariff: null,
};

export async function readProviderRow(repo: Repository): Promise<ProviderSettingsRow | undefined> {
  const row = await repo.read((tx) => tx.get("settings", "provider"));
  return row?.value as ProviderSettingsRow | undefined;
}

// The settings come from the UI, so they are checked here before anything is stored.
export function validateProviderSettings(s: ProviderSettingsInput): void {
  const ok =
    s.baseUrl.trim() !== "" &&
    s.model.trim() !== "" &&
    Number.isFinite(s.timeoutMs) &&
    s.timeoutMs > 0 &&
    Number.isFinite(s.maxInputChars) &&
    s.maxInputChars >= 200 &&
    (s.tokenLimit === null || (Number.isFinite(s.tokenLimit) && s.tokenLimit > 0));
  if (!ok) throw new SbError({ code: "invalid_settings", message: "Настройки провайдера некорректны", retryable: false });
}

// Built field by field so the key can never end up in the stored row.
export function toProviderRow(s: ProviderSettingsInput, pluginId: string): ProviderSettingsRow {
  return {
    pluginId,
    baseUrl: s.baseUrl,
    model: s.model,
    timeoutMs: s.timeoutMs,
    maxInputChars: s.maxInputChars,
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
