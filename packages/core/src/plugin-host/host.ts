import {
  checkCompatibility,
  HOST_API_VERSION,
  parseManifest,
  SbError,
  type InstallCandidateDto,
  type PluginContext,
  type PluginDto,
  type PluginModule,
  type ReadonlyFs,
  type SerializedError,
} from "@second-brain/plugin-sdk";
import type { Repository, WriteTx } from "../repository";
import type { PluginDataRow, PluginRow } from "../rows";
import type { EventBus } from "./events";

export interface PluginHostDeps {
  repo: Repository;
  fs: ReadonlyFs;
  fetch: typeof fetch;
  now: () => Date;
  bundled: PluginModule[];
  installCandidates: PluginModule[];
  safeMode?: boolean;
  events: EventBus;
}

export interface PluginHost {
  init(): Promise<void>; // first run: install bundled (builtIn: true) and enable them; later runs: re-activate rows in state "enabled"; rows whose module is unknown → state "missing"
  reload(): Promise<void>; // dispose every active plugin, forget in-memory state, then init() again over the current rows
  list(): Promise<PluginDto[]>;
  candidates(): Promise<InstallCandidateDto[]>;
  install(candidateId: string): Promise<PluginDto>;
  replace(id: string, module: PluginModule, rollback: () => Promise<void>): Promise<PluginDto>;
  enable(id: string): Promise<void>;
  disable(id: string): Promise<void>;
  remove(id: string, o: { deleteData: boolean }): Promise<void>;
  enabled(): { id: string; module: PluginModule; ctx: PluginContext }[]; // only state "enabled", in install order
  context(id: string): PluginContext;
  dispose(): Promise<void>; // dispose() every enabled plugin, swallowing errors
}

const BUNDLED_FLAG = "bundledInstalled";
const BUNDLED_IDS = "bundledPluginIds";
const STORAGE_LIMIT = 65_536;
const ENABLEABLE: PluginRow["state"][] = ["installed", "disabled", "error"];

function hostError(code: string, message: string): SbError {
  return new SbError({ code, message, retryable: false });
}

// Such a plugin can never run, so enable and disable leave its error row alone.
function isBlocked(row: PluginRow): boolean {
  const code = row.error?.code;
  return row.state === "error" && (code === "incompatible_api" || code === "invalid_manifest");
}

function activateError(e: unknown): SerializedError {
  return e instanceof SbError
    ? e.toJSON()
    : { code: "plugin_activate_failed", message: "Плагин не запустился", retryable: true };
}

// Job and card rows reference their session through payload.sessionId or sessionId.
async function deleteKnowledge(tx: WriteTx, pluginId: string): Promise<void> {
  for (const d of await tx.all("pluginData", { pluginId })) await tx.delete("pluginData", d.id);
  const sessionIds = new Set<string>();
  for (const source of await tx.all("sources", { pluginId })) {
    for (const s of await tx.all("sessions", { sourceId: source.id })) {
      sessionIds.add(s.id);
      for (const m of await tx.all("messages", { sessionId: s.id })) await tx.delete("messages", m.id);
      for (const c of await tx.all("chunks", { sessionId: s.id })) await tx.delete("chunks", c.id);
      for (const card of await tx.all("cards", { sessionId: s.id })) {
        for (const a of await tx.all("atoms", { cardId: card.id })) await tx.delete("atoms", a.id);
        await tx.delete("cards", card.id);
      }
      await tx.delete("sessions", s.id);
    }
    await tx.delete("sources", source.id);
  }
  for (const job of await tx.all("jobs")) {
    const sessionId = job.payload.sessionId;
    if (sessionId !== undefined && sessionIds.has(sessionId)) await tx.delete("jobs", job.id);
  }
}

export function createPluginHost(deps: PluginHostDeps): PluginHost {
  const { repo, events } = deps;
  // Plugins whose state is "enabled" (the rows are the source of truth; this is the live set).
  const active = new Map<string, PluginModule>();
  // Install order: the first time an id is seen (install or init) it gets the next number.
  const order = new Map<string, number>();
  const track = (id: string) => {
    if (!order.has(id)) order.set(id, order.size);
  };
  const inOrder = <T extends { id: string }>(items: T[]): T[] => {
    for (const item of items) track(item.id);
    return [...items].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  };
  const findModule = (id: string) =>
    [...deps.bundled, ...deps.installCandidates].find((m) => m.manifest.id === id);

  function makeContext(pluginId: string): PluginContext {
    const log = (level: "info" | "warn" | "error") => (msg: string, f?: object) =>
      console[level](`[plugin:${pluginId}]`, msg, f ?? {});
    const dataId = (key: string) => `${pluginId}:${key}`;
    return {
      pluginId,
      fs: deps.fs,
      fetch: deps.fetch,
      now: deps.now,
      logger: { info: log("info"), warn: log("warn"), error: log("error") },
      storage: {
        async get(key) {
          const row = await repo.read((tx) => tx.get("pluginData", dataId(key)));
          return row?.value;
        },
        async set(key, value, schemaVersion) {
          if ((JSON.stringify(value) ?? "").length > STORAGE_LIMIT) {
            throw new SbError({
              code: "storage_limit_exceeded",
              message: "Значение плагина больше 64 КБ",
              retryable: false,
            });
          }
          const row: PluginDataRow = { id: dataId(key), pluginId, key, schemaVersion, value };
          await repo.write((tx) => tx.put("pluginData", row));
        },
      },
    };
  }

  const toDto = (row: PluginRow): PluginDto => {
    const m = row.manifest;
    return {
      id: row.id,
      name: m.name,
      version: m.version,
      apiVersionRange: m.apiVersionRange,
      capabilities: m.capabilities,
      state: row.state,
      error: row.error,
      builtIn: row.builtIn,
      description: m.description,
      author: m.author,
      license: m.license,
      navLabel: findModule(row.id)?.uiPage?.navLabel ?? null,
    };
  };

  async function getRow(id: string): Promise<PluginRow> {
    const row = await repo.read((tx) => tx.get("plugins", id));
    if (!row) throw hostError("not_found", "Плагин не найден");
    return row;
  }

  // Every state write goes through here, so each change is announced.
  async function save(row: PluginRow): Promise<void> {
    await repo.write((tx) => tx.put("plugins", row));
    events.emit({ type: "plugin.stateChanged", pluginId: row.id });
  }

  async function setState(
    row: PluginRow,
    state: PluginRow["state"],
    error: SerializedError | null = null,
  ): Promise<PluginRow> {
    const next: PluginRow = { ...row, state, error };
    await save(next);
    return next;
  }

  // Plugin code runs here, outside any repository transaction.
  async function startPlugin(row: PluginRow, module: PluginModule): Promise<PluginRow> {
    const enabling = await setState(row, "enabling");
    try {
      await module.activate?.(makeContext(row.id));
    } catch (e) {
      return setState(enabling, "error", activateError(e));
    }
    active.set(row.id, module);
    return setState(enabling, "enabled");
  }

  // Best-effort: a failing dispose must not block disable, remove or shutdown.
  async function disposeModule(id: string): Promise<void> {
    try {
      await findModule(id)?.dispose?.();
    } catch (e) {
      makeContext(id).logger.warn("dispose failed", { error: String(e) });
    }
  }

  // Stores the module as installed (or error when it cannot run), then enables it when compatible.
  async function addPlugin(module: PluginModule, builtIn: boolean): Promise<PluginRow> {
    const id = module.manifest.id;
    track(id);
    const base: PluginRow = {
      id,
      manifest: module.manifest,
      state: "installed",
      error: null,
      builtIn,
      installedAt: deps.now().toISOString(),
    };
    const parsed = parseManifest(module.manifest);
    if (!parsed.ok) {
      return setState(base, "error", {
        code: "invalid_manifest",
        message: "Манифест плагина некорректен",
        retryable: false,
        details: { issues: parsed.issues },
      });
    }
    const compat = checkCompatibility(parsed.manifest.apiVersionRange);
    if (!compat.ok) {
      return setState(base, "error", {
        code: "incompatible_api",
        message: `Плагин требует API ${parsed.manifest.apiVersionRange}, а хост поддерживает ${HOST_API_VERSION}`,
        retryable: false,
        details: { reason: compat.reason },
      });
    }
    return startPlugin(await setState(base, "installed"), module);
  }

  async function init(): Promise<void> {
    const installedBefore = await repo.read((tx) => tx.get("settings", BUNDLED_FLAG));
    let tracked = await repo.read((tx) => tx.get("settings", BUNDLED_IDS));
    if (!installedBefore) {
      for (const m of deps.bundled) await addPlugin(m, true);
      await repo.write((tx) => tx.put("settings", { id: BUNDLED_FLAG, value: true }));
      tracked = { id: BUNDLED_IDS, value: deps.bundled.map((module) => module.manifest.id) };
      await repo.write((tx) => tx.put("settings", tracked!));
    } else {
      const currentRows = await repo.read((tx) => tx.all("plugins"));
      const trackedIds = new Set(Array.isArray(tracked?.value)
        ? tracked.value.filter((id): id is string => typeof id === "string")
        : [...currentRows.map((row) => row.id), "openai-compatible"]);
      for (const module of deps.bundled) {
        const id = module.manifest.id;
        const exists = currentRows.some((row) => row.id === id);
        if (!trackedIds.has(id) && !exists) await addPlugin(module, true);
        trackedIds.add(id);
      }
      await repo.write((tx) => tx.put("settings", { id: BUNDLED_IDS, value: [...trackedIds] }));
    }
    const rows = (await repo.read((tx) => tx.all("plugins"))).sort((a, b) =>
      a.installedAt.localeCompare(b.installedAt),
    );
    for (const row of rows) {
      track(row.id);
      const module = findModule(row.id);
      if (!module) {
        if (deps.safeMode && !row.builtIn) continue;
        await setState(row, "missing");
      } else if ((row.state === "enabled" || row.state === "enabling") && !active.has(row.id)) {
        // "enabling" means the previous run stopped mid-activation; the user still wanted it on.
        await startPlugin(row, module);
      }
    }
  }

  return {
    init,

    async reload() {
      for (const id of [...active.keys()]) await disposeModule(id);
      active.clear();
      order.clear();
      await init();
    },

    async list() {
      return inOrder(await repo.read((tx) => tx.all("plugins"))).map(toDto);
    },

    async candidates() {
      const installed = new Set((await repo.read((tx) => tx.all("plugins"))).map((r) => r.id));
      return deps.installCandidates.map((m) => ({
        id: m.manifest.id,
        manifest: m.manifest,
        compatibility: checkCompatibility(m.manifest.apiVersionRange),
        installed: installed.has(m.manifest.id),
      }));
    },

    async install(candidateId) {
      const module = deps.installCandidates.find((m) => m.manifest.id === candidateId);
      if (!module) throw hostError("not_found", "Плагин не найден");
      if (await repo.read((tx) => tx.get("plugins", candidateId))) {
        throw hostError("duplicate_plugin", "Плагин уже установлен");
      }
      return toDto(await addPlugin(module, false));
    },

    async replace(id, module, rollback) {
      const row = await getRow(id);
      if (row.builtIn || module.manifest.id !== id) throw hostError("plugin_replace_forbidden", "Встроенный плагин нельзя заменить");
      const previousModule = active.get(id) ?? findModule(id);
      const wasEnabled = row.state === "enabled";
      if (wasEnabled) {
        try { await previousModule?.dispose?.(); }
        catch (error) { makeContext(id).logger.warn("dispose failed", { error: String(error) }); }
        active.delete(id);
      }
      if (wasEnabled) {
        try {
          await module.activate?.(makeContext(id));
        } catch {
          try { await module.dispose?.(); } catch { /* A failed activation must not block rollback. */ }
          await rollback();
          let restored = true;
          try { await previousModule?.activate?.(makeContext(id)); } catch (restoreError) {
            restored = false;
            makeContext(id).logger.error("previous plugin activation failed", { error: String(restoreError) });
          }
          if (restored && previousModule) active.set(id, previousModule);
          if (!restored) await save({ ...row, state: "error", error: { code: "plugin_restore_failed", message: "Предыдущая версия не запустилась после отката; перезапустите приложение без плагинов", retryable: false } });
          if (!restored) throw new SbError({ code: "plugin_restore_failed", message: "Предыдущая версия не запустилась после отката; перезапустите приложение без плагинов", retryable: false });
          throw new SbError({ code: "plugin_replace_failed", message: "Новая версия не запустилась; предыдущая версия восстановлена", retryable: false });
        }
      }
      if (wasEnabled) active.set(id, module);
      const state: PluginRow["state"] = wasEnabled ? "enabled" : row.state === "installed" ? "installed" : "disabled";
      const next = { ...row, manifest: module.manifest, state, error: null };
      try {
        await save(next);
      } catch {
        if (wasEnabled) {
          try { await module.dispose?.(); } catch { /* A failed replacement must not block rollback. */ }
          active.delete(id);
        }
        await rollback();
        if (wasEnabled) {
          let restored = true;
          try { await previousModule?.activate?.(makeContext(id)); } catch (restoreError) {
            restored = false;
            makeContext(id).logger.error("previous plugin activation failed", { error: String(restoreError) });
          }
          if (restored && previousModule) active.set(id, previousModule);
          if (!restored) {
            await save({ ...row, state: "error", error: { code: "plugin_restore_failed", message: "Предыдущая версия не запустилась после отката; перезапустите приложение без плагинов", retryable: false } }).catch(() => {});
            throw new SbError({ code: "plugin_restore_failed", message: "Предыдущая версия не запустилась после отката; перезапустите приложение без плагинов", retryable: false });
          }
        }
        await save(row).catch(() => {});
        throw new SbError({ code: "plugin_replace_failed", message: "Новая версия не запустилась; предыдущая версия восстановлена", retryable: false });
      }
      return toDto(next);
    },

    async enable(id) {
      const row = await getRow(id);
      if (isBlocked(row)) throw hostError("incompatible_api", "Плагин несовместим с этой версией приложения");
      if (!ENABLEABLE.includes(row.state)) {
        throw hostError("invalid_state", "Действие недоступно в текущем состоянии плагина");
      }
      const module = findModule(id);
      if (!module) throw hostError("not_found", "Код плагина не найден");
      await startPlugin(row, module);
    },

    async disable(id) {
      const row = await getRow(id);
      if (isBlocked(row)) return;
      if (row.state !== "enabled" && row.state !== "error") {
        throw hostError("invalid_state", "Действие недоступно в текущем состоянии плагина");
      }
      await disposeModule(id);
      active.delete(id);
      await setState(row, "disabled");
    },

    async remove(id, o) {
      await getRow(id);
      if (active.has(id)) await disposeModule(id);
      active.delete(id);
      order.delete(id);
      await repo.write(async (tx) => {
        await tx.delete("plugins", id);
        if (o.deleteData) await deleteKnowledge(tx, id);
      });
      events.emit({ type: "plugin.stateChanged", pluginId: id });
    },

    enabled() {
      const live = [...active].map(([id, module]) => ({ id, module }));
      return inOrder(live).map(({ id, module }) => ({ id, module, ctx: makeContext(id) }));
    },

    context(id) {
      return makeContext(id);
    },

    async dispose() {
      for (const id of [...active.keys()]) await disposeModule(id);
      active.clear();
    },
  };
}
