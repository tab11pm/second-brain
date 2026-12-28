import type { CoreClient } from "@second-brain/plugin-sdk";
import { z } from "zod";
import type { CoreMethod } from "./protocol";

// Dates cross the channel as ISO strings (the DTOs type them as string), so no z.date().
const id = z.string();
const jobState = z.enum(["queued", "running", "succeeded", "retry_wait", "failed", "cancelled"]);
const projectSelection = z.strictObject({
  selected: z.boolean(),
  importFrom: z.string().nullable(),
  exclusions: z.array(z.string()),
});
const searchQuery = z.strictObject({
  text: z.string(),
  projectIds: z.array(id).optional(),
  sourceIds: z.array(id).optional(),
  kinds: z.array(z.enum(["card", "message"])).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  actuality: z.enum(["current", "superseded", "all"]).optional(),
  preferFresh: z.boolean().optional(),
  cursor: z.string().optional(),
  limit: z.number().int().optional(),
});
const atomType = z.enum(["fact", "decision", "problem", "solution", "constraint"]);
const recentQuery = z.strictObject({
  since: z.iso.datetime().optional(),
  types: z.array(atomType).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
const tariff = z.strictObject({
  inputPer1M: z.number(),
  outputPer1M: z.number(),
  currency: z.string(),
});
const providerSettingsInput = z.strictObject({
  pluginId: z.string().optional(),
  baseUrl: z.string(),
  model: z.string(),
  executablePath: z.string().optional(),
  apiKey: z.string().optional(),
  timeoutMs: z.number(),
  maxInputChars: z.number(),
  parallelRequests: z.number().optional(),
  tokenLimit: z.number().nullable(),
  tariff: tariff.nullable(),
});

// One tuple per method: the arguments exactly as CoreClient declares them.
export const coreClientSchemas: { [K in CoreMethod]: z.ZodType<Parameters<CoreClient[K]>> } = {
  getStatus: z.tuple([]),
  listSources: z.tuple([]),
  setSourceRoot: z.tuple([id, z.string()]),
  listProjects: z.tuple([]),
  getProject: z.tuple([id]),
  updateProjectSelection: z.tuple([id, projectSelection]),
  mergeProjects: z.tuple([id, id]),
  estimateImport: z.tuple([]),
  runSync: z.tuple([z.strictObject({ sourceId: id.optional() }).optional()]),
  listJobs: z.tuple([z.strictObject({ state: z.array(jobState).optional() }).optional()]),
  pauseQueue: z.tuple([]),
  resumeQueue: z.tuple([]),
  cancelQueued: z.tuple([]),
  cancelRunning: z.tuple([]),
  retryFailed: z.tuple([]),
  search: z.tuple([searchQuery]),
  listRecentCards: z.tuple([recentQuery]),
  listReplacements: z.tuple([]),
  getRecord: z.tuple([id]),
  getSourceExcerpt: z.tuple([id, z.strictObject({ before: z.number().optional(), after: z.number().optional() }).optional()]),
  confirmSupersedes: z.tuple([id]),
  rebuildCards: z.tuple([z.strictObject({ projectId: id })]),
  getProviderSettings: z.tuple([]),
  saveProviderSettings: z.tuple([providerSettingsInput]),
  testProvider: z.tuple([]),
  listModels: z.tuple([
    z.strictObject({ pluginId: id, baseUrl: z.string(), apiKey: z.string().optional(), executablePath: z.string().optional() }),
  ]),
  getUsage: z.tuple([]),
  listPlugins: z.tuple([]),
  listInstallCandidates: z.tuple([]),
  installPlugin: z.tuple([id]),
  enablePlugin: z.tuple([id]),
  disablePlugin: z.tuple([id]),
  removePlugin: z.tuple([id, z.strictObject({ deleteData: z.boolean() })]),
  deleteSession: z.tuple([id, z.strictObject({ exclude: z.boolean() })]),
  listTombstones: z.tuple([]),
  removeTombstone: z.tuple([id]),
  exportData: z.tuple([z.enum(["json", "markdown"])]),
  createBackup: z.tuple([]),
  restoreBackup: z.tuple([z.string()]),
};
