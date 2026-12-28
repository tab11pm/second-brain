import semver from "semver";
import { z } from "zod";

export type Capability = "connector" | "processor" | "llm-provider" | "exporter" | "ui-page";

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersionRange: string;
  description: string;
  author: string;
  license: string;
  capabilities: Capability[];
  entries: { backend?: string; ui?: string; uiStyles?: string };
  settingsSchema?: Record<string, unknown>;
  declaredAccess?: string[];
}

export const manifestSchema: z.ZodType<PluginManifest> = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,63}$/, "Invalid id format"),
  name: z.string().min(1),
  version: z.string().refine((v) => semver.valid(v) !== null, "Invalid semver version"),
  apiVersionRange: z.string().min(1),
  description: z.string(),
  author: z.string(),
  license: z.string(),
  capabilities: z
    .array(z.enum(["connector", "processor", "llm-provider", "exporter", "ui-page"]))
    .min(1),
  entries: z.object({ backend: z.string().optional(), ui: z.string().optional(), uiStyles: z.string().optional() }),
  settingsSchema: z.record(z.string(), z.unknown()).optional(),
  declaredAccess: z.array(z.string()).optional(),
});

export type ManifestParseResult =
  | { ok: true; manifest: PluginManifest }
  | { ok: false; issues: string[] };

export function parseManifest(input: unknown): ManifestParseResult {
  const r = manifestSchema.safeParse(input);
  if (r.success) return { ok: true, manifest: r.data };
  return {
    ok: false,
    issues: r.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)),
  };
}
