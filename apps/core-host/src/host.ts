import openaiCompatible from "@second-brain/plugin-openai-compatible";
import codexProvider from "@second-brain/plugin-codex-provider";
import { callMcpTool, createCore, type Core, type CoreDeps } from "@second-brain/core";
import { toSerializedError, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { dirname, join, resolve } from "node:path";
import { broadcastEvents, serveCore } from "./channel-server";
import { coreClientSchemas } from "./schemas";
import { createSqliteRepository } from "./storage/sqlite-repository";
import { openDatabase } from "./storage/migrations";
import { createRuntimeFs } from "./runtime-fs";
import { createRuntimePlugins } from "./runtime-plugins";
import { startMcpHostServer } from "./mcp/server";
import type { DatabaseFailureCode, HostToMain, MainToHost, Wire } from "./protocol";
import { ExternalPluginError, finalizePluginInstall, inspectPluginFolder, installPluginFolder, lazyPluginModule, loadExternalPluginModules, rollbackPluginInstall, type PluginFolderInspection } from "./external-plugin-registry";
import type { PluginModule } from "@second-brain/plugin-sdk";

export interface HostIo {
  send(m: HostToMain): void;
  onMessage(cb: (m: MainToHost, port: Wire | null) => void): void;
  exit(code: number): void;
}

interface Live {
  core: Core;
  bc: ReturnType<typeof broadcastEvents>;
  mcp: Awaited<ReturnType<typeof startMcpHostServer>>;
}

// Names and error codes only: a line may never carry arguments or the key.
const log = (line: string) => console.error(line);

const fs: ReadonlyFs = createRuntimeFs();
const externalStates = new WeakMap<Core, { pluginsDir: string; candidates: PluginModule[] }>();
const pendingPluginInspections = new Map<string, { folder: string; inspection: PluginFolderInspection; expiresAt: number }>();

// Nothing here starts a process: Codex runs only when the user picks it, for a card run or to list its models.
export const bundledPlugins = (): PluginModule[] => [openaiCompatible, codexProvider, ...createRuntimePlugins()];

const defaultMakeCore = async (secrets: CoreDeps["secrets"], dataDir: string, safeMode = false) => {
  const db = openDatabase(join(dataDir, "second-brain.db"));
  try {
    const bundled = bundledPlugins();
    const pluginsDir = join(dirname(dataDir), "plugins");
    const candidates = safeMode ? [] : await loadExternalPluginModules(pluginsDir, new Set(bundled.map((module) => module.manifest.id)));
    const core = await createCore({
      repo: createSqliteRepository(db),
      fs,
      fetch,
      now: () => new Date(),
      platform: process.platform === "win32" ? "win32" : "linux",
      bundled,
      installCandidates: candidates,
      safeMode,
      secrets,
    });
    externalStates.set(core, { pluginsDir, candidates });
    const dispose = core.dispose.bind(core);
    core.dispose = async () => {
      try {
        await dispose();
      } finally {
        db.close();
      }
    };
    return core;
  } catch (error) {
    db.close();
    throw error;
  }
};

const isDatabaseFailure = (error: unknown): error is { code: DatabaseFailureCode } =>
  typeof error === "object" && error !== null &&
  ["db_corrupt", "db_schema_newer", "db_backup_failed", "db_open_failed"].includes(String((error as { code?: unknown }).code));

function safePluginError(error: unknown): { code: string; message: string } {
  const rawCode = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  const code = error instanceof ExternalPluginError ? error.code : rawCode || "plugin_operation_failed";
  const messages: Record<string, string> = {
    plugin_folder_invalid: "Не удалось прочитать папку плагина",
    plugin_manifest_missing: "В папке нет файла plugin.json",
    plugin_manifest_invalid: "Манифест плагина некорректен",
    plugin_reserved_id: "Этот идентификатор зарезервирован",
    plugin_entry_missing: "В манифесте не указан необходимый файл плагина",
    plugin_artifact_missing: "В папке отсутствует объявленный файл плагина",
    plugin_unsafe_path: "Манифест содержит небезопасный путь",
    plugin_unsafe_file: "Папка плагина содержит небезопасный файл",
    plugin_too_large: "Папка плагина превышает 100 МБ",
    plugin_too_deep: "Структура папки плагина слишком вложенная",
    plugin_too_many_files: "В папке плагина слишком много файлов",
    plugin_incompatible_api: "Плагин требует неподдерживаемую версию API",
    plugin_changed_after_review: "Файлы плагина изменились после проверки; выберите папку ещё раз",
    plugin_inspection_expired: "Проверка плагина истекла; выберите папку ещё раз",
    plugin_replace_failed: "Новая версия не запустилась; предыдущая версия восстановлена",
    plugin_restore_failed: "Предыдущая версия не запустилась после отката; перезапустите приложение без плагинов",
    plugin_activation_failed: "Плагин установлен, но не запустился; проверьте его состояние",
  };
  return { code, message: messages[code] ?? "Операция с плагином не выполнена" };
}

type JobLane = "import" | "card";

export function runHost(
  io: HostIo,
  o: {
    tickMs?: number;
    syncMs?: number;
    makeCore?: (secrets: CoreDeps["secrets"], dataDir: string, safeMode?: boolean) => Promise<Core>;
    makeMcp?: (core: Core, dataDir: string) => Promise<Awaited<ReturnType<typeof startMcpHostServer>>>;
  } = {},
): void {
  const tickMs = o.tickMs ?? 500;
  const syncMs = o.syncMs ?? 15 * 60 * 1000;
  const makeCore = o.makeCore ?? defaultMakeCore;
  const makeMcp = o.makeMcp ?? ((core, dataDir) => startMcpHostServer({ profileDir: dataDir, onCall: (name, args) => callMcpTool(core, name, args) }));

  let started = false;
  let stopped = false;
  let exited = false;
  let starting: Promise<void> | null = null;
  let live: Live | null = null;
  // One loop per job lane, so a long card never holds up imports or the other card slots; the periodic sync has a loop of its own.
  const laneTimers: Partial<Record<JobLane, ReturnType<typeof setTimeout>>> = {};
  const laneFlights: Record<JobLane, Promise<void>> = { import: Promise.resolve(), card: Promise.resolve() };
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let syncFlight: Promise<void> = Promise.resolve();
  const snapshotRequests = new Set<number>();
  const pluginRequests = new Set<number>();
  let installingPlugin = false;
  let snapshotInProgress = false;
  // Ports may arrive while the core is still being created; they wait here.
  let onLive: (l: Live) => void = () => {};
  const whenLive = new Promise<Live>((resolve) => (onLive = resolve));

  const schedule = (core: Core, lane: JobLane) => {
    laneTimers[lane] = setTimeout(() => {
      laneFlights[lane] = core.tick(lane).catch((e: unknown) => log(`tick ${lane} failed: ${toSerializedError(e).code}`));
      // Not after the tick: a free card slot must be filled while the other cards still run.
      if (!stopped) schedule(core, lane);
    }, tickMs);
  };

  const scheduleSync = (core: Core) => {
    syncTimer = setTimeout(() => {
      syncFlight = core
        .runSync({})
        .catch((e: unknown) => log(`sync failed: ${toSerializedError(e).code}`))
        .then(() => {
          if (!stopped) scheduleSync(core);
        });
    }, syncMs);
  };

  const start = async (m: Extract<MainToHost, { type: "init" }>) => {
    let key = m.secret;
    const secrets: CoreDeps["secrets"] = {
      get: () => key,
      set: (v) => {
        key = v;
        // Only the system keyring is persisted by main; memory-only keys never leave the host.
        if (m.keyStorage === "system") io.send({ type: "secret", value: v });
      },
      storage: m.keyStorage,
    };
    const safeMode = m.safeMode === true;
    const core = await makeCore(secrets, m.dataDir, safeMode);
    if (stopped) {
      try {
        await core.dispose();
      } catch (e) {
        log(`dispose failed: ${toSerializedError(e).code}`);
      }
      return;
    }
    let mcp: Awaited<ReturnType<typeof startMcpHostServer>>;
    try { mcp = await makeMcp(core, m.dataDir); }
    catch (error) {
      await core.dispose();
      throw error;
    }
    if (stopped) {
      await mcp.close();
      await core.dispose();
      return;
    }
    live = { core, bc: broadcastEvents(core), mcp };
    io.send({ type: "ready", safeMode });
    onLive(live);
    schedule(core, "import");
    schedule(core, "card");
    scheduleSync(core);
  };

  const serve = async (wire: Wire) => {
    const { core, bc } = await whenLive;
    serveCore(wire, core, coreClientSchemas, log);
    bc.add(wire);
  };

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(laneTimers.import);
    clearTimeout(laneTimers.card);
    clearTimeout(syncTimer);
    await starting;
    await Promise.all([laneFlights.import, laneFlights.card, syncFlight]);
    live?.bc.stop();
    // Plugins get their dispose hook; a failure must not keep the app from quitting.
    if (live) {
      try {
        await live.mcp.close();
      } catch (e) {
        log(`mcp close failed: ${toSerializedError(e).code}`);
      }
      try {
        await live.core.dispose();
      } catch (e) {
        log(`dispose failed: ${toSerializedError(e).code}`);
      }
    }
    if (!exited) {
      exited = true;
      io.exit(0);
    }
  };

  io.onMessage((m, port) => {
    if (m.type === "init") {
      if (started) return;
      started = true;
      starting = start(m).catch((e: unknown) => {
        log(`core failed to start: ${toSerializedError(e).code}`);
        if (isDatabaseFailure(e)) io.send({ type: "fatal", code: e.code });
        if (!exited) {
          exited = true;
          io.exit(1);
        }
      });
    } else if (m.type === "port") {
      if (port) void serve(port);
    } else if (m.type === "snapshot") {
      if (snapshotRequests.has(m.requestId)) return;
      snapshotRequests.add(m.requestId);
      if (installingPlugin || snapshotInProgress) {
        io.send({ type: "snapshot-result", requestId: m.requestId, ok: false, error: { code: "host_control_busy", message: "Дождитесь завершения текущей операции" } });
        snapshotRequests.delete(m.requestId);
        return;
      }
      snapshotInProgress = true;
      void whenLive.then(async ({ core }) => {
        const result = m.action === "save" ? await core.saveSnapshot(m.path) : await core.restoreSnapshot(m.path);
        io.send({ type: "snapshot-result", requestId: m.requestId, ok: true, result });
      }).catch((error: unknown) => {
        const serialized = toSerializedError(error);
        const messages: Record<string, string> = {
          "backup.unsupported": "Резервное копирование недоступно",
          backup_failed: "Не удалось создать или восстановить резервную копию",
          backup_invalid: "Резервная копия повреждена или не поддерживается; исходная база не изменена",
          backup_schema_unsupported: "Резервная копия создана несовместимой версией; исходная база не изменена",
          db_backup_failed: "Не удалось создать или восстановить резервную копию",
          db_corrupt: "Файл базы данных повреждён",
          db_schema_newer: "Файл базы создан более новой версией приложения",
        };
        io.send({ type: "snapshot-result", requestId: m.requestId, ok: false, error: { code: serialized.code, message: messages[serialized.code] ?? "Операция с резервной копией не выполнена" } });
      }).finally(() => { snapshotInProgress = false; snapshotRequests.delete(m.requestId); });
    } else if (m.type === "plugin-inspect") {
      if (pluginRequests.has(m.requestId)) return;
      pluginRequests.add(m.requestId);
      void (async () => {
        try {
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(m.inspectionId)) throw new ExternalPluginError("plugin_inspection_invalid", "Не удалось проверить запрос установки");
          const reserved = new Set(bundledPlugins().map((module) => module.manifest.id));
          const inspection = await inspectPluginFolder(m.path, reserved);
          if (inspection.compatibility !== "compatible") {
            io.send({ type: "plugin-inspect-result", requestId: m.requestId, ok: true, result: { manifest: { id: inspection.manifest.id, name: inspection.manifest.name, version: inspection.manifest.version, description: inspection.manifest.description, declaredAccess: inspection.manifest.declaredAccess ?? [] }, compatibility: inspection.compatibility, issues: ["Требуется неподдерживаемая версия API"] } });
            return;
          }
          pendingPluginInspections.set(m.inspectionId, { folder: resolve(m.path), inspection, expiresAt: Date.now() + 5 * 60 * 1000 });
          while (pendingPluginInspections.size > 16) pendingPluginInspections.delete(pendingPluginInspections.keys().next().value!);
          io.send({ type: "plugin-inspect-result", requestId: m.requestId, ok: true, result: { manifest: { id: inspection.manifest.id, name: inspection.manifest.name, version: inspection.manifest.version, description: inspection.manifest.description, declaredAccess: inspection.manifest.declaredAccess ?? [] }, compatibility: inspection.compatibility, issues: [] } });
        } catch (error) {
          const failure = safePluginError(error);
          io.send({ type: "plugin-inspect-result", requestId: m.requestId, ok: false, error: failure });
        } finally { pluginRequests.delete(m.requestId); }
      })();
    } else if (m.type === "plugin-install") {
      if (pluginRequests.has(m.requestId)) return;
      pluginRequests.add(m.requestId);
      if (installingPlugin) {
        pluginRequests.delete(m.requestId);
        io.send({ type: "plugin-install-result", requestId: m.requestId, ok: false, error: { code: "plugin_install_busy", message: "Дождитесь завершения текущей установки" } });
        return;
      }
      if (snapshotInProgress) {
        pluginRequests.delete(m.requestId);
        io.send({ type: "plugin-install-result", requestId: m.requestId, ok: false, error: { code: "host_control_busy", message: "Дождитесь завершения текущей операции" } });
        return;
      }
      installingPlugin = true;
      void (async () => {
        try {
          const pending = pendingPluginInspections.get(m.inspectionId);
          pendingPluginInspections.delete(m.inspectionId);
          if (!pending || pending.expiresAt < Date.now()) throw new ExternalPluginError("plugin_inspection_expired", "Проверка плагина истекла; выберите папку ещё раз");
          const { core } = await whenLive;
          const runtime = externalStates.get(core);
          if (!runtime) throw new ExternalPluginError("plugin_host_unavailable", "Установка плагинов недоступна");
          const existingIndex = runtime.candidates.findIndex((candidate) => candidate.manifest.id === pending.inspection.manifest.id);
          const existingModule = existingIndex >= 0 ? runtime.candidates[existingIndex] : null;
          const installedRows = await core.listPlugins();
          const existingRow = installedRows.some((plugin) => plugin.id === pending.inspection.manifest.id);
          if (existingRow && !existingModule) throw new ExternalPluginError("plugin_host_unavailable", "Плагин уже установлен, но его файлы недоступны");
          const previous = await installPluginFolder(pending.folder, runtime.pluginsDir, pending.inspection.contentHash, existingModule !== null);
          const nextModule = lazyPluginModule(previous.installedPath, previous.inspection);
          if (existingRow && existingModule) {
            runtime.candidates[existingIndex] = nextModule;
            await core.replaceExternalPlugin(pending.inspection.manifest.id, nextModule, async () => {
              await rollbackPluginInstall(previous.installedPath, previous.previousPath);
              runtime.candidates[existingIndex] = existingModule;
            });
            await finalizePluginInstall(previous.previousPath);
          } else {
            if (existingIndex >= 0) runtime.candidates[existingIndex] = nextModule;
            else runtime.candidates.push(nextModule);
            try {
              const installed = await core.installPlugin(nextModule.manifest.id);
              if (installed.state === "error") throw new ExternalPluginError("plugin_activation_failed", "Плагин установлен, но не запустился; проверьте его состояние");
              await finalizePluginInstall(previous.previousPath);
            } catch (error) {
              await rollbackPluginInstall(previous.installedPath, previous.previousPath);
              if (existingModule && existingIndex >= 0) runtime.candidates[existingIndex] = existingModule;
              else if (existingIndex < 0) runtime.candidates.splice(runtime.candidates.indexOf(nextModule), 1);
              throw error;
            }
          }
          io.send({ type: "plugin-install-result", requestId: m.requestId, ok: true, result: { id: nextModule.manifest.id, name: nextModule.manifest.name, version: nextModule.manifest.version } });
        } catch (error) {
          io.send({ type: "plugin-install-result", requestId: m.requestId, ok: false, error: safePluginError(error) });
        } finally { pluginRequests.delete(m.requestId); installingPlugin = false; }
      })();
    } else if (m.type === "stop") {
      void stop();
    } else {
      void stop();
    }
  });
}
