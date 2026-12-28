import {
  SbError,
  toSerializedError,
  type CoreClient,
  type JobState,
  type ModelOption,
  type PluginModule,
  type ReadonlyFs,
} from "@second-brain/plugin-sdk";
import { confirmSupersedes, rebuildCards } from "./core/cards";
import { createHandlers } from "./core/handlers";
import { compareProjects, mergeProjectRows, toProjectDto } from "./core/projects";
import {
  budgetExhausted,
  type EnabledEntry,
  PROVIDER_DEFAULTS,
  providerRowId,
  readKeyOwner,
  readProviderRow,
  resolveProvider,
  type ProviderSettingsRow,
  toProviderRow,
  validateProviderSettings,
  validExecutablePath,
  withoutExecutablePath,
} from "./core/provider";
import { readPaused, toJobDto } from "./core/queue";
import { readExcerpt, readRecord } from "./core/records";
import { buildStatus, JOB_STATES } from "./core/status";
import { ensureSources, toSourceDto } from "./core/sources";
import { syncSources } from "./core/sync";
import { readImportEstimate, summarizeUsage } from "./core/usage";
import { mergePendingChunks } from "./import/merge-chunks";
import { createBackup, restoreBackup } from "./data/backup";
import { deleteSession, listTombstones, removeTombstone } from "./data/delete";
import { exportData } from "./data/export";
import { transition, type JobEvent } from "./jobs/machine";
import { createRunner } from "./jobs/runner";
import { createEventBus } from "./plugin-host/events";
import { createPluginHost } from "./plugin-host/host";
import type { Repository } from "./repository";
import type { JobRow } from "./rows";
import { buildSearchDocuments, searchRecords } from "./search/search";
import { listRecentCardsFrom, listReplacementsFrom } from "./recent/recent";

export interface CoreDeps {
  repo: Repository;
  fs: ReadonlyFs;
  fetch: typeof fetch;
  now: () => Date;
  platform: "linux" | "win32";
  bundled: PluginModule[];
  installCandidates: PluginModule[];
  safeMode?: boolean;
  // The API key lives only here, in memory (LLM-07).
  secrets: { get(): string | null; set(v: string | null): void; storage: "system" | "memory" };
}

export interface Core extends CoreClient {
  // Without a type both job lanes run; with one, only that lane (its leases, retries and queued jobs).
  tick(type?: JobRow["type"]): Promise<void>;
  dispose(): Promise<void>;
  replaceExternalPlugin(id: string, module: PluginModule, rollback: () => Promise<void>): Promise<void>;
  saveSnapshot(path: string): Promise<{ sizeBytes: number; createdAt: string }>;
  restoreSnapshot(path: string): Promise<{ safetyPath: string; missingPlugins: string[] }>;
}

const notFound = (message: string) => new SbError({ code: "not_found", message, retryable: false });
const LIST_TIMEOUT_MS = 30_000;

export async function createCore(deps: CoreDeps): Promise<Core> {
  const { repo, now } = deps;
  await repo.rebuildSearchIndex?.(buildSearchDocuments);

  // The previous run may have died mid-job. Its lease is gone, so the job goes back to the queue (JOB-01).
  await repo.write(async (tx) => {
    for (const job of await tx.all("jobs", { state: "running" })) {
      await tx.put("jobs", transition(job, { type: "leaseExpired" }, now()));
    }
  });

  const events = createEventBus();
  const host = createPluginHost({
    repo,
    fs: deps.fs,
    fetch: deps.fetch,
    now,
    bundled: deps.bundled,
    installCandidates: deps.installCandidates,
    safeMode: deps.safeMode,
    events,
  });
  await host.init();
  await ensureSources(repo, host.enabled(), deps.platform);

  const providers = () => host.enabled().filter((e) => e.module.llmProvider);
  // A stored "" (or no row) means the first enabled provider; a stored id that is not enabled means none.
  const activeEntry = (row: ProviderSettingsRow | undefined) =>
    row?.pluginId ? providers().find((e) => e.id === row.pluginId) : providers()[0];
  // The key is offered only to the provider it was saved for, or to any provider while no owner is recorded.
  const keyOwnedBy = async (pluginId: string) => {
    const owner = await readKeyOwner(repo);
    return owner === null || owner === pluginId;
  };
  const hasKeyFor = async (entry: EnabledEntry) =>
    entry.module.llmProvider?.auth !== "none" && (await keyOwnedBy(entry.id)) && deps.secrets.get() !== null;
  const activeProvider = async () => {
    const row = await readProviderRow(repo);
    const entry = activeEntry(row);
    return resolveProvider(row, entry, entry && (await keyOwnedBy(entry.id)) ? deps.secrets.get() : null);
  };
  // A provider's form starts from its own saved row, else the active row when it is this provider's, else its defaults.
  // Rows saved before a field existed lack it, so every field is overlaid on the defaults.
  async function formRow(id: string, row: ProviderSettingsRow | undefined, activeId: string | undefined): Promise<ProviderSettingsRow> {
    const saved = await readProviderRow(repo, providerRowId(id));
    const own = saved ?? (row && (row.pluginId === id || activeId === id) ? row : undefined);
    const defaults = providers().find((e) => e.id === id)?.module.llmProvider?.defaults;
    return { ...PROVIDER_DEFAULTS, ...defaults, ...own, pluginId: id };
  }
  // The key's owner in this machine's store, read before a restore replaces the rows. With none recorded, the provider
  // active now owns a key that exists.
  async function localKeyOwner(): Promise<string | null> {
    const owner = await readKeyOwner(repo);
    if (owner !== null) return owner;
    const entry = activeEntry(await readProviderRow(repo));
    return entry && (entry.module.llmProvider?.auth ?? "api-key") === "api-key" && deps.secrets.get() !== null ? entry.id : null;
  }

  const runner = createRunner({
    repo,
    now,
    concurrency: { import: 1, card: PROVIDER_DEFAULTS.parallelRequests },
    handlers: createHandlers({ repo, host, events, now, activeProvider }),
    env: async () => {
      const row = await readProviderRow(repo);
      // Without a token limit the budget cannot be exhausted, so the usage rows are not read on every tick.
      const usage = row?.tokenLimit == null ? [] : await repo.read((tx) => tx.all("usage"));
      return {
        paused: await readPaused(repo),
        providerConfigured: (await activeProvider()) !== null,
        budgetExhausted: budgetExhausted(row, usage),
        cardConcurrency: row?.parallelRequests ?? PROVIDER_DEFAULTS.parallelRequests,
      };
    },
    onChange: (jobId) => events.emit({ type: "job.changed", jobId }),
  });

  // Queue actions change several jobs at once, so each changed job is announced here.
  async function changeJobs(states: JobState[], ev: JobEvent): Promise<void> {
    const changed = await repo.write(async (tx) => {
      const out: JobRow[] = [];
      for (const state of states) {
        for (const job of await tx.all("jobs", { state })) {
          const next = transition(job, ev, now());
          await tx.put("jobs", next);
          out.push(next);
        }
      }
      return out;
    });
    for (const job of changed) events.emit({ type: "job.changed", jobId: job.id });
  }

  const setPaused = (paused: boolean) => repo.write((tx) => tx.put("settings", { id: "queue", value: { paused } }));
  const projectSnapshot = () =>
    repo.read(async (tx) => ({ projects: await tx.all("projects"), sessions: await tx.all("sessions") }));
  let restoring = false;
  const pendingSyncs = new Set<Promise<void>>();
  const runSync = (opts?: Parameters<typeof syncSources>[1]): Promise<void> => {
    if (restoring) return Promise.resolve();
    const operation = syncSources({ repo, host, events, now }, opts);
    pendingSyncs.add(operation);
    void operation.then(() => pendingSyncs.delete(operation), () => pendingSyncs.delete(operation));
    return operation;
  };

  async function finishRestore(): Promise<string[]> {
    await host.reload();
    await ensureSources(repo, host.enabled(), deps.platform);
    const plugins = await repo.read((tx) => tx.all("plugins"));
    for (const plugin of plugins) events.emit({ type: "plugin.stateChanged", pluginId: plugin.id });
    events.emit({ type: "record.changed", recordId: "*" });
    return plugins.filter((plugin) => plugin.state === "missing").map((plugin) => plugin.id);
  }

  // The stored key goes only to the provider that owns it, at the address it was saved for (LLM-07).
  async function storedKeyAt(pluginId: string, baseUrl: string): Promise<string> {
    // The saved address comes from the same lookup the form uses, so installs from before per-provider rows work too.
    const row = await readProviderRow(repo);
    const saved = await formRow(pluginId, row, activeEntry(row)?.id);
    const stored = deps.secrets.get();
    if (stored === null || saved.baseUrl !== baseUrl || (await localKeyOwner()) !== pluginId) {
      throw new SbError({ code: "auth_failed", message: "Введите API-ключ для этого адреса", retryable: false });
    }
    return stored;
  }

  // The form's unsaved values; nothing is stored.
  async function listProviderModels(q: Parameters<CoreClient["listModels"]>[0]): Promise<ModelOption[]> {
    const entry = providers().find((e) => e.id === q.pluginId);
    const llm = entry?.module.llmProvider;
    const executablePath = q.executablePath ?? "";
    if (!entry || !llm || !validExecutablePath(executablePath, llm.executable)) {
      throw new SbError({ code: "invalid_settings", message: "Провайдер не выбран или выключен", retryable: false });
    }
    if (!llm.listModels) return [];
    let apiKey = "";
    if (llm.auth !== "none") {
      if (q.baseUrl.trim() === "") throw new SbError({ code: "invalid_settings", message: "Настройки провайдера некорректны", retryable: false });
      apiKey = q.apiKey || (await storedKeyAt(entry.id, q.baseUrl));
    }
    return llm.listModels(
      entry.ctx,
      { baseUrl: q.baseUrl, model: "", apiKey, timeoutMs: LIST_TIMEOUT_MS, maxInputChars: PROVIDER_DEFAULTS.maxInputChars, executablePath },
      AbortSignal.timeout(LIST_TIMEOUT_MS),
    );
  }

  return {
    async getStatus() {
      const snap = await repo.read(async (tx) => {
        const jobCounts = {} as Record<JobState, number>;
        const imports = {} as Record<JobState, number>;
        for (const state of JOB_STATES) {
          jobCounts[state] = await tx.count("jobs", { state });
          imports[state] = await tx.count("jobs", { type: "import", state });
        }
        // Cards are the rest: one count per state for the imports is all the stage bars need.
        const cards = {} as Record<JobState, number>;
        for (const state of JOB_STATES) cards[state] = jobCounts[state] - imports[state];
        return {
          jobCounts,
          jobCountsByType: { import: imports, card: cards },
          blockedCount: jobCounts.queued - (await tx.count("jobs", { state: "queued", blockedReason: null })),
          counts: {
            projects: await tx.count("projects"),
            sessions: await tx.count("sessions"),
            messages: await tx.count("messages", { current: true }),
            cards: await tx.count("cards", { status: "ready" }),
          },
          errorJobs: [...(await tx.all("jobs", { state: "failed" })), ...(await tx.all("jobs", { state: "retry_wait" }))],
          importJobs: await tx.all("jobs", { type: "import", state: "succeeded" }),
          sourceSuccessAt: (await tx.all("sources")).map((source) => source.lastSuccessAt),
        };
      });
      return buildStatus(snap, { paused: await readPaused(repo), providerConfigured: (await activeProvider()) !== null });
    },

    async listSources() {
      const { sources, sessions } = await repo.read(async (tx) => ({
        sources: await tx.all("sources"),
        sessions: await tx.all("sessions"),
      }));
      return sources.map((s) => toSourceDto(s, sessions));
    },

    async setSourceRoot(sourceId, root) {
      await repo.write(async (tx) => {
        const row = await tx.get("sources", sourceId);
        if (!row) throw notFound("Источник не найден");
        await tx.put("sources", { ...row, root, diagnostic: null });
      });
      events.emit({ type: "source.statusChanged", sourceId });
    },

    async listProjects() {
      const { projects, sessions } = await projectSnapshot();
      return projects.map((p) => toProjectDto(p, sessions)).sort(compareProjects);
    },

    async getProject(id) {
      const { projects, sessions } = await projectSnapshot();
      const project = projects.find((p) => p.id === id);
      if (!project) throw notFound("Проект не найден");
      return toProjectDto(project, sessions);
    },

    async updateProjectSelection(id, sel) {
      await repo.write(async (tx) => {
        const project = await tx.get("projects", id);
        if (!project) throw notFound("Проект не найден");
        await tx.put("projects", {
          ...project,
          selected: sel.selected,
          importFrom: sel.importFrom,
          exclusions: sel.exclusions,
          isNew: false,
        });
      });
    },

    // Only an explicit call merges projects (PRJ-03).
    async mergeProjects(targetId, otherId) {
      if (targetId === otherId) {
        throw new SbError({ code: "invalid_merge", message: "Нельзя объединить проект с самим собой", retryable: false });
      }
      const movedJobIds = await repo.write(async (tx) => {
        const target = await tx.get("projects", targetId);
        const other = await tx.get("projects", otherId);
        if (!target || !other) throw notFound("Проект не найден");
        for (const s of await tx.all("sessions", { projectId: otherId })) {
          await tx.put("sessions", { ...s, projectId: targetId });
        }
        for (const c of await tx.all("cards", { projectId: otherId })) {
          await tx.put("cards", { ...c, projectId: targetId });
        }
        const jobs = await tx.all("jobs", { projectId: otherId });
        for (const j of jobs) await tx.put("jobs", { ...j, projectId: targetId });
        await tx.put("projects", mergeProjectRows(target, other));
        await tx.delete("projects", otherId);
        return jobs.map((j) => j.id);
      });
      for (const jobId of movedJobIds) events.emit({ type: "job.changed", jobId });
    },

    async estimateImport() {
      const tariff = (await readProviderRow(repo))?.tariff ?? null;
      return repo.read((tx) => readImportEstimate(tx, tariff));
    },

    runSync,

    async listJobs(f) {
      // A state filter reads only those states (indexed); without one every job is read.
      const jobs = await repo.read(async (tx) => {
        if (!f?.state) return tx.all("jobs");
        const out: JobRow[] = [];
        for (const state of new Set(f.state)) out.push(...(await tx.all("jobs", { state })));
        return out;
      });
      return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toJobDto);
    },

    async pauseQueue() {
      await setPaused(true);
    },

    async resumeQueue() {
      await setPaused(false);
    },

    async cancelQueued() {
      await changeJobs(["queued", "retry_wait"], { type: "cancel" });
    },

    async cancelRunning() {
      runner.cancelRunning();
    },

    async retryFailed() {
      await changeJobs(["failed"], { type: "manualRetry" });
      runner.clearQuotaHold();
    },

    search: (q) => repo.search ? repo.search(q, now()) : repo.read((tx) => searchRecords(tx, q, now())),

    listRecentCards: (q) => repo.listRecentCards ? repo.listRecentCards(q) : repo.read((tx) => listRecentCardsFrom(tx, q)),
    listReplacements: () => repo.listReplacements ? repo.listReplacements() : repo.read((tx) => listReplacementsFrom(tx)),

    async getRecord(id) {
      const record = await repo.read((tx) => readRecord(tx, id));
      if (!record) throw notFound("Запись не найдена");
      return record;
    },

    async getSourceExcerpt(messageId, { before = 2, after = 2 } = {}) {
      const excerpt = await repo.read((tx) => readExcerpt(tx, messageId, before, after));
      if (!excerpt) throw notFound("Сообщение не найдено");
      return excerpt;
    },

    confirmSupersedes: (atomId) => confirmSupersedes({ repo, events }, atomId),
    rebuildCards: (scope) => rebuildCards({ repo, events, now }, scope.projectId),

    async getProviderSettings() {
      const row = await readProviderRow(repo);
      const entry = activeEntry(row);
      const id = entry?.id ?? row?.pluginId ?? "";
      const shown = await formRow(id, row, entry?.id);
      return {
        ...shown,
        // Empty until a provider is saved: the UI reads it as "never configured".
        pluginId: row ? id : "",
        hasKey: entry !== undefined && (await hasKeyFor(entry)),
        keyStorage: deps.secrets.storage,
        configured: (await activeProvider()) !== null,
        providers: await Promise.all(
          providers().map(async (e) => ({
            id: e.id,
            name: e.module.manifest.name,
            auth: e.module.llmProvider?.auth ?? "api-key",
            executable: e.module.llmProvider?.executable ?? "",
            hasKey: await hasKeyFor(e),
            settings: await formRow(e.id, row, entry?.id),
          })),
        ),
      };
    },

    async saveProviderSettings(s) {
      const row = await readProviderRow(repo);
      const pluginId = s.pluginId ?? activeEntry(row)?.id ?? "";
      const entry = providers().find((e) => e.id === pluginId);
      if (!entry) throw new SbError({ code: "invalid_settings", message: "Провайдер не выбран или выключен", retryable: false });
      const auth = entry.module.llmProvider?.auth ?? "api-key";
      validateProviderSettings(s, auth, entry.module.llmProvider?.executable);
      const next = toProviderRow(s, pluginId);
      // Only an api-key provider has a key; an omitted key keeps the current one, an empty one clears it.
      const key = auth === "api-key" ? s.apiKey : undefined;
      const owner = await readKeyOwner(repo);
      // Rows from before per-provider rows: the active row belongs to the provider it names, or to the first enabled one when it names none.
      const previousId = row ? row.pluginId || activeEntry(row)?.id : undefined;
      const previous = previousId ? providers().find((e) => e.id === previousId) : undefined;
      const previousHasKey = previous !== undefined && (previous.module.llmProvider?.auth ?? "api-key") === "api-key";
      const adoptKey = key === undefined && owner === null && previousHasKey && deps.secrets.get() !== null;
      const newOwner = key ? pluginId : adoptKey ? previousId : undefined;
      await repo.write(async (tx) => {
        await tx.put("settings", { id: "provider", value: next });
        await tx.put("settings", { id: providerRowId(pluginId), value: next });
        if (row && previousId && previousId !== pluginId && !(await tx.get("settings", providerRowId(previousId)))) {
          await tx.put("settings", { id: providerRowId(previousId), value: { ...PROVIDER_DEFAULTS, ...row, pluginId: previousId } });
        }
        if (newOwner) await tx.put("settings", { id: "providerKeyOwner", value: newOwner });
      });
      // A key saved for another provider is not cleared by this one.
      if (key !== undefined && (key !== "" || owner === null || owner === pluginId)) deps.secrets.set(key === "" ? null : key);
      // A new provider or key may lift a subscription limit.
      runner.clearQuotaHold();
      // A larger request size may join chunks that were split for a smaller one.
      if (s.maxInputChars > (row?.maxInputChars ?? PROVIDER_DEFAULTS.maxInputChars)) {
        for (const jobId of await mergePendingChunks(repo, s.maxInputChars, now())) events.emit({ type: "job.changed", jobId });
      }
    },

    async testProvider() {
      const active = await activeProvider();
      if (!active) {
        return { ok: false, error: { code: "provider_not_configured", message: "Провайдер не настроен", retryable: false } };
      }
      try {
        await active.provider.testConnection(active.ctx, active.config, AbortSignal.timeout(active.config.timeoutMs));
        return { ok: true };
      } catch (e) {
        return { ok: false, error: toSerializedError(e) };
      }
    },

    async listModels(q) {
      try {
        return { ok: true, models: await listProviderModels(q) };
      } catch (e) {
        return { ok: false, error: toSerializedError(e) };
      }
    },

    getUsage: async () => summarizeUsage(await repo.read((tx) => tx.all("usage"))),

    listPlugins: () => host.list(),
    listInstallCandidates: () => host.candidates(),

    async installPlugin(candidateId) {
      const plugin = await host.install(candidateId);
      await ensureSources(repo, host.enabled(), deps.platform);
      return plugin;
    },

    async replaceExternalPlugin(id, module, rollback) {
      await host.replace(id, module, rollback);
      await ensureSources(repo, host.enabled(), deps.platform);
    },

    async enablePlugin(id) {
      await host.enable(id);
      await ensureSources(repo, host.enabled(), deps.platform);
    },

    async disablePlugin(id) {
      await host.disable(id);
      await ensureSources(repo, host.enabled(), deps.platform);
    },

    async removePlugin(id, o) {
      await host.remove(id, o);
      await ensureSources(repo, host.enabled(), deps.platform);
    },

    deleteSession: (sessionId, o) => deleteSession({ repo, events, now }, sessionId, o),
    listTombstones: () => listTombstones(repo),
    removeTombstone: (id) => removeTombstone(repo, id),
    exportData: (format) => exportData({ repo, now }, format),
    createBackup: () => repo.snapshotTo ? Promise.reject(new SbError({ code: "backup.unsupported", message: "Используйте снимок SQLite", retryable: false })) : createBackup({ repo, now }),
    restoreBackup: async (content) => repo.swapFrom
      ? Promise.reject(new SbError({ code: "backup.unsupported", message: "Используйте снимок SQLite", retryable: false }))
      : restoreBackup({ repo, now, events, host, runner, platform: deps.platform, keyOwner: await localKeyOwner() }, content),

    saveSnapshot(path) {
      if (!repo.snapshotTo) return Promise.reject(new SbError({ code: "backup.unsupported", message: "SQLite backup is unavailable", retryable: false }));
      return repo.snapshotTo(path);
    },

    async restoreSnapshot(path) {
      if (!repo.swapFrom) throw new SbError({ code: "backup.unsupported", message: "SQLite restore is unavailable", retryable: false });
      let safetyPath: string;
      const keyOwner = await localKeyOwner();
      try {
        ({ safetyPath } = await repo.swapFrom(path, async (tx) => {
          for (const job of await tx.all("jobs", { state: "running" })) await tx.put("jobs", transition(job, { type: "leaseExpired" }, now()));
          await tx.put("settings", { id: "queue", value: { paused: true } });
          for (const source of await tx.all("sources")) {
            await tx.put("sources", { ...source, root: "", diagnostic: { status: "not_found", message: "После восстановления повторно выберите папку источника.", expected: "Папка источника" } });
          }
          for (const setting of await tx.all("settings")) await tx.put("settings", withoutExecutablePath(setting));
          await tx.delete("settings", "providerKeyOwner");
          if (keyOwner) await tx.put("settings", { id: "providerKeyOwner", value: keyOwner });
        }, async () => {
          restoring = true;
          await Promise.all([...pendingSyncs]);
          await runner.quiesce();
        }));
      } finally {
        restoring = false;
        runner.resume();
      }
      return { safetyPath, missingPlugins: await finishRestore() };
    },

    subscribe: events.subscribe,

    tick: (type) => runner.tick(type),

    async dispose() {
      runner.cancelRunning();
      await host.dispose();
    },
  };
}
