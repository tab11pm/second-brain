import { SbError, type FileDto } from "@second-brain/plugin-sdk";
import { withoutExecutablePath } from "../core/provider";
import { ensureSources } from "../core/sources";
import { transition } from "../jobs/machine";
import type { Runner } from "../jobs/runner";
import type { EventBus } from "../plugin-host/events";
import type { PluginHost } from "../plugin-host/host";
import type { Repository } from "../repository";
import { STORE_NAMES, type Stores, type StoreName } from "../rows";

type Dump = { [S in StoreName]: Stores[S][] };
type Obj = Record<string, unknown>;

const FORMAT = "second-brain-backup";
const SCHEMA_VERSION = 1;

export function fileStamp(now: Date): string {
  return now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

// The repository holds no key and no plugin code (rows are data), so the dump is safe to store as is.
export async function createBackup(d: { repo: Repository; now: () => Date }): Promise<FileDto> {
  const now = d.now();
  const data = await d.repo.dump();
  const backup = {
    format: FORMAT,
    schemaVersion: SCHEMA_VERSION,
    createdAt: now.toISOString(),
    app: "demo",
    data,
    plugins: data.plugins.map((p) => ({ id: p.id, version: p.manifest.version })),
  };
  return {
    filename: `second-brain-backup-${fileStamp(now)}.json`,
    mime: "application/json",
    content: JSON.stringify(backup, null, 2),
  };
}

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = () =>
  new SbError({ code: "backup_invalid", message: "Файл не является резервной копией Second Brain или повреждён", retryable: false });

// Every check that can reject a file runs here, before the restore writes anything.
function parseBackup(content: string): Partial<Dump> {
  let backup: unknown;
  try {
    backup = JSON.parse(content);
  } catch {
    throw invalid();
  }
  if (!isObject(backup) || backup.format !== FORMAT) throw invalid();
  const version = backup.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) throw invalid();
  if (version > SCHEMA_VERSION) {
    throw new SbError({
      code: "backup_schema_unsupported",
      message: "Резервная копия создана более новой версией приложения",
      retryable: false,
    });
  }
  if (!isObject(backup.data)) throw invalid();
  const data = backup.data;
  for (const store of STORE_NAMES) {
    const rows = data[store];
    if (rows !== undefined && !(Array.isArray(rows) && rows.every((r) => isObject(r) && typeof r.id === "string"))) {
      throw invalid();
    }
  }
  return data as Partial<Dump>;
}

export interface RestoreDeps {
  repo: Repository;
  now: () => Date;
  events: EventBus;
  host: PluginHost;
  runner: Runner;
  platform: "linux" | "win32";
  keyOwner: string | null; // this machine's key owner, read before the restore; the file's owner is not ours
}

// Replaces the whole database. The file is validated before the running jobs are stopped or anything is written.
export async function restoreBackup(
  d: RestoreDeps,
  content: string,
): Promise<{ safetyBackup: FileDto; missingPlugins: string[] }> {
  const data = parseBackup(content);
  const now = d.now();
  d.runner.cancelRunning();
  const safetyBackup = await createBackup(d);

  // Paused and expired leases go into the same replace as the data, so no tick can start a restored job first.
  const tables = Object.fromEntries(STORE_NAMES.map((s) => [s, data[s] ?? []])) as Dump;
  tables.jobs = tables.jobs.map((j) => (j.state === "running" ? transition(j, { type: "leaseExpired" }, now) : j));
  tables.settings = [
    ...tables.settings.filter((s) => s.id !== "queue" && s.id !== "providerKeyOwner").map(withoutExecutablePath),
    { id: "queue", value: { paused: true } },
    ...(d.keyOwner === null ? [] : [{ id: "providerKeyOwner", value: d.keyOwner }]),
  ];
  await d.repo.replaceAll(tables);

  await d.host.reload();
  await ensureSources(d.repo, d.host.enabled(), d.platform);
  const plugins = await d.repo.read((tx) => tx.all("plugins"));
  for (const p of plugins) d.events.emit({ type: "plugin.stateChanged", pluginId: p.id });
  d.events.emit({ type: "record.changed", recordId: "*" });
  return { safetyBackup, missingPlugins: plugins.filter((p) => p.state === "missing").map((p) => p.id) };
}
