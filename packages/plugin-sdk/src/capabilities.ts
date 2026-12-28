import type { ComponentType, ReactNode } from "react";
import type { CoreClient } from "./api";
import type { PluginContext } from "./context";
import type { PluginManifest } from "./manifest";

export interface DiscoveredSession {
  externalId: string;
  projectPath: string;
  title: string | null;
  lastActivityAt: string | null;
  sizeBytes: number;
  modifiedAt?: string;
  // Changes when the source may have changed (size and mtime of the file). Without it the core uses size and last activity.
  stamp?: string;
  locator: string;
}

export interface SourceMessage {
  externalId: string;
  role: "user" | "assistant" | "tool" | "system";
  order: number;
  text: string;
  eventAt: string | null;
  toolName?: string;
}

export interface SourceIssue {
  kind: "unknown_format" | "incomplete_record" | "oversized_record" | "access_denied" | "truncated";
  locator: string;
  detail: string;
}

export interface ChangePage {
  messages: SourceMessage[];
  cursor: string;
  hasMore: boolean;
  issues: SourceIssue[];
}

export interface SourceDiagnostic {
  status: "ok" | "not_found" | "access_denied" | "unknown_format";
  message: string;
  expected: string;
}

export interface ConnectorCapability {
  parserVersion: string;
  formats: string[];
  defaultRoots(platform: "linux" | "win32"): string[];
  discover(ctx: PluginContext, root: string): Promise<DiscoveredSession[]>;
  readChanges(
    ctx: PluginContext,
    req: { locator: string; cursor: string | null },
    signal: AbortSignal,
  ): Promise<ChangePage>;
  diagnose(ctx: PluginContext, root: string): Promise<SourceDiagnostic>;
}

export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string; // "" when the provider's auth is "none"
  timeoutMs: number;
  maxInputChars: number;
  executablePath?: string; // set only by providers that run a local program
}

export interface GenerateResult {
  output: unknown;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export interface ModelOption {
  id: string;
  name: string;
}

export interface LlmProviderCapability {
  auth?: "api-key" | "none"; // "api-key" by default; "none" providers need no key, URL or model
  defaults?: { timeoutMs: number; maxInputChars: number }; // used for a provider's first saved settings
  executable?: string; // base name of the local program this provider runs, e.g. "codex"; a path must name it
  testConnection(ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal): Promise<void>;
  // Optional: a provider without it offers no model list. Called with unsaved form values, never stores anything.
  listModels?(ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal): Promise<ModelOption[]>;
  generate(
    ctx: PluginContext,
    cfg: ProviderConfig,
    req: { system: string; user: string; jsonSchema: object },
    signal: AbortSignal,
  ): Promise<GenerateResult>;
}

export interface UiPageProps {
  core: CoreClient;
  pluginId: string;
  open(target: { record: string } | { screen: "search" | "projects" | "status" | "model" }): void;
  heading: ReactNode; // the page's h1 that takes route focus; a plugin with layout "panes" places it
}

// The route is always /p/<pluginId>.
export interface UiPageCapability {
  navLabel: string;
  Component: ComponentType<UiPageProps>;
  layout?: "page" | "panes"; // "page" by default: the app draws the h1 and the panel
}

export interface PluginModule {
  manifest: PluginManifest;
  activate?(ctx: PluginContext): void | Promise<void>;
  dispose?(): void | Promise<void>;
  connector?: ConnectorCapability;
  llmProvider?: LlmProviderCapability;
  uiPage?: UiPageCapability;
}

export function definePlugin(m: PluginModule): PluginModule {
  return m;
}
