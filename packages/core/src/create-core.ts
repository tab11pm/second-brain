import {
  SbError,
  toSerializedError,
  type CoreClient,
  type JobState,
  type PluginModule,
  type ReadonlyFs,
} from "@second-brain/plugin-sdk";
import { confirmSupersedes, rebuildCards } from "./core/cards";
import { createHandlers } from "./core/handlers";
import { compareProjects, mergeProjectRows, toProjectDto } from "./core/projects";
import {
  budgetExhausted,
  PROVIDER_DEFAULTS,
  readProviderRow,
  resolveProvider,
  toProviderRow,
  validateProviderSettings,
} from "./core/provider";
import { readPaused, toJobDto } from "./core/queue";
import { readExcerpt, readRecord } from "./core/records";
import { buildStatus } from "./core/status";
import { ensureSources, toSourceDto } from "./core/sources";
import { syncSources } from "./core/sync";
import { readImportEstimate, summarizeUsage } from "./core/usage";
import { createBackup, restoreBackup } from "./data/backup";
import { deleteSession, listTombstones, removeTombstone } from "./data/delete";
import { exportData } from "./data/export";
import { transition, type JobEvent } from "./jobs/machine";
import { createRunner } from "./jobs/runner";
import { createEventBus } from "./plugin-host/events";
import { createPluginHost } from "./plugin-host/host";
import type { Repository } from "./repository";
import type { JobRow } from "./rows";
import { searchRecords } from "./search/search";

export interface CoreDeps {
  repo: Repository;
  fs: ReadonlyFs;
  fetch: typeof fetch;
  now: () => Date;
  platform: "linux" | "win32";
  bundled: PluginModule[];
  installCandidates: PluginModule[];
  // The API key lives only here, in memory (LLM-07).
  secrets: { get(): string | null; set(v: string | null): void; storage: "system" | "memory" };
}

export interface Core extends CoreClient {
  tick(): Promise<void>;
  dispose(): Promise<void>;
}

const notFound = (message: string) => new SbError({ code: "not_found", message, retryable: false });

export async function createCore(deps: CoreDeps): Promise<Core> {
  const { repo, now } = deps;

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
    events,
  });
  await host.init();
  await ensureSources(repo, host.enabled(), deps.platform);

  const enabledProvider = () => host.enabled().find((e) => e.module.llmProvider);
  const activeProvider = async () => resolveProvider(await readProviderRow(repo), enabledProvider(), deps.secrets.get());

  const runner = createRunner({
    repo,
    now,
    concurrency: { import: 1, card: 1 },
    handlers: createHandlers({ repo, host, events, now, activeProvider }),
    env: async () => {
      const usage = await repo.read((tx) => tx.all("usage"));
      return {
        paused: await readPaused(repo),
        providerConfigured: (await activeProvider()) !== null,
        budgetExhausted: budgetExhausted(await readProviderRow(repo), usage),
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

  return {
    async getStatus() {
      const snap = await repo.read(async (tx) => ({
        jobs: await tx.all("jobs"),
        projects: await tx.all("projects"),
        sessions: await tx.all("sessions"),
        messages: await tx.all("messages", { current: true }),
        cards: await tx.all("cards", { status: "ready" }),
      }));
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

    runSync: (opts) => syncSources({ repo, host, events, now }, opts),

    async listJobs(f) {
      const jobs = await repo.read((tx) => tx.all("jobs"));
      return jobs
        .filter((j) => !f?.state || f.state.includes(j.state))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(toJobDto);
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
    },

    search: (q) => repo.read((tx) => searchRecords(tx, q, now())),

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
      const stored = { ...PROVIDER_DEFAULTS, ...(await readProviderRow(repo)) };
      return {
        ...stored,
        hasKey: deps.secrets.get() !== null,
        keyStorage: deps.secrets.storage,
        configured: (await activeProvider()) !== null,
      };
    },

    async saveProviderSettings(s) {
      validateProviderSettings(s);
      const pluginId = enabledProvider()?.id ?? "";
      await repo.write((tx) => tx.put("settings", { id: "provider", value: toProviderRow(s, pluginId) }));
      // An omitted key keeps the current one; an empty key clears it.
      if (s.apiKey !== undefined) deps.secrets.set(s.apiKey === "" ? null : s.apiKey);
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

    getUsage: async () => summarizeUsage(await repo.read((tx) => tx.all("usage"))),

    listPlugins: () => host.list(),
    listInstallCandidates: () => host.candidates(),

    async installPlugin(candidateId) {
      const plugin = await host.install(candidateId);
      await ensureSources(repo, host.enabled(), deps.platform);
      return plugin;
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
    createBackup: () => createBackup({ repo, now }),
    restoreBackup: (content) =>
      restoreBackup({ repo, now, events, host, runner, platform: deps.platform }, content),

    subscribe: events.subscribe,

    tick: () => runner.tick(),

    async dispose() {
      runner.cancelRunning();
      await host.dispose();
    },
  };
}
