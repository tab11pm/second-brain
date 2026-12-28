import { createHash, randomUUID } from "node:crypto";
import { chmod, cp, lstat, mkdir, readFile, readdir, rename, rm } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { checkCompatibility, parseManifest, type PluginManifest, type PluginModule } from "@second-brain/plugin-sdk";

const ID = /^[a-z0-9][a-z0-9.-]{1,63}$/;
const MAX_PACKAGE_BYTES = 100 * 1024 * 1024;
const MAX_PACKAGE_ENTRIES = 10_000;
const MAX_PACKAGE_DEPTH = 64;
const RESERVED = new Set(["openai-compatible", "codex-provider", "codex", "claude-code", "dashboard"]);

export interface PluginFolderInspection {
  manifest: PluginManifest;
  compatibility: "compatible" | "incompatible";
  contentHash: string;
}

export class ExternalPluginError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

function safePath(root: string, entry: string): string {
  if (!entry || entry.includes("\\") || entry.includes("\0") || isAbsolute(entry)) throw new ExternalPluginError("plugin_unsafe_path", "Недопустимый путь файла плагина");
  const parts = entry.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) throw new ExternalPluginError("plugin_unsafe_path", "Недопустимый путь файла плагина");
  const file = resolve(root, ...parts);
  const rel = relative(root, file);
  if (!rel || rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) throw new ExternalPluginError("plugin_unsafe_path", "Недопустимый путь файла плагина");
  return file;
}

async function filesUnder(root: string): Promise<{ paths: string[]; bytes: number }> {
  const paths: string[] = [];
  let bytes = 0;
  let entries = 0;
  const visit = async (dir: string, depth: number) => {
    if (depth > MAX_PACKAGE_DEPTH) throw new ExternalPluginError("plugin_too_deep", "Структура папки плагина слишком вложенная");
    for (const name of await readdir(dir)) {
      entries += 1;
      if (entries > MAX_PACKAGE_ENTRIES) throw new ExternalPluginError("plugin_too_many_files", "В папке плагина слишком много файлов");
      const path = join(dir, name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) throw new ExternalPluginError("plugin_unsafe_file", "Папка плагина содержит небезопасный файл");
      if (stat.isDirectory()) await visit(path, depth + 1);
      else {
        bytes += Number(stat.size);
        if (bytes > MAX_PACKAGE_BYTES) throw new ExternalPluginError("plugin_too_large", "Папка плагина превышает 100 МБ");
        paths.push(relative(root, path).split(sep).join("/"));
      }
    }
  };
  await visit(root, 0);
  return { paths: paths.sort(), bytes };
}

async function packageHash(root: string): Promise<string> {
  const { paths } = await filesUnder(root);
  const hash = createHash("sha256");
  for (const path of paths) {
    hash.update(path).update("\0");
    hash.update(await readFile(safePath(root, path))).update("\0");
  }
  return hash.digest("hex");
}

export async function inspectPluginFolder(folder: string, reserved: ReadonlySet<string> = RESERVED): Promise<PluginFolderInspection> {
  const root = resolve(folder);
  const rootStat = await lstat(root).catch(() => null);
  if (!rootStat?.isDirectory() || rootStat.isSymbolicLink()) throw new ExternalPluginError("plugin_folder_invalid", "Не удалось прочитать папку плагина");
  const manifestPath = join(root, "plugin.json");
  const manifestStat = await lstat(manifestPath).catch(() => null);
  if (!manifestStat?.isFile() || manifestStat.isSymbolicLink()) throw new ExternalPluginError("plugin_manifest_missing", "В папке нет файла plugin.json");
  let raw: unknown;
  try { raw = JSON.parse(await readFile(manifestPath, "utf8")); }
  catch { throw new ExternalPluginError("plugin_manifest_invalid", "Файл plugin.json повреждён"); }
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new ExternalPluginError("plugin_manifest_invalid", "Манифест плагина некорректен");
  const manifest = parsed.manifest;
  if (!ID.test(manifest.id) || reserved.has(manifest.id)) throw new ExternalPluginError("plugin_reserved_id", "Этот идентификатор зарезервирован");
  const compat = checkCompatibility(manifest.apiVersionRange);
  if (manifest.capabilities.includes("connector") && !manifest.entries.backend) throw new ExternalPluginError("plugin_entry_missing", "Для коннектора не указан backend-файл");
  if (manifest.capabilities.includes("llm-provider") && !manifest.entries.backend) throw new ExternalPluginError("plugin_entry_missing", "Для провайдера не указан backend-файл");
  if (manifest.capabilities.includes("ui-page") && !manifest.entries.ui) throw new ExternalPluginError("plugin_entry_missing", "Для страницы интерфейса не указан UI-файл");
  for (const entry of [manifest.entries.backend, manifest.entries.ui, manifest.entries.uiStyles]) {
    if (!entry) continue;
    const path = safePath(root, entry);
    const stat = await lstat(path).catch(() => null);
    if (!stat?.isFile() || stat.isSymbolicLink()) throw new ExternalPluginError("plugin_artifact_missing", "В папке отсутствует объявленный файл плагина");
    if (entry === manifest.entries.backend && ![".js", ".mjs"].includes(extname(entry))) throw new ExternalPluginError("plugin_entry_invalid", "Backend должен быть готовым ES-модулем .js или .mjs");
  }
  await filesUnder(root);
  return { manifest, compatibility: compat.ok ? "compatible" : "incompatible", contentHash: await packageHash(root) };
}

export async function installPluginFolder(folder: string, pluginsDir: string, approvedHash: string, keepPrevious = false): Promise<{ inspection: PluginFolderInspection; installedPath: string; previousPath: string | null }> {
  const inspection = await inspectPluginFolder(folder);
  if (inspection.compatibility !== "compatible") throw new ExternalPluginError("plugin_incompatible_api", "Плагин требует неподдерживаемую версию API");
  if (inspection.contentHash !== approvedHash) throw new ExternalPluginError("plugin_changed_after_review", "Файлы плагина изменились после подтверждения доверия");
  const destination = join(pluginsDir, inspection.manifest.id);
  await mkdir(pluginsDir, { recursive: true, mode: 0o700 });
  await chmod(pluginsDir, 0o700);
  const stage = join(pluginsDir, `.install-${inspection.manifest.id}-${randomUUID()}`);
  const previous = `${destination}.previous-${randomUUID()}`;
  let movedPrevious = false;
  try {
    await cp(resolve(folder), stage, { recursive: true, errorOnExist: true, force: false, dereference: false, preserveTimestamps: true });
    await chmod(stage, 0o700);
    const staged = await inspectPluginFolder(stage);
    if (staged.contentHash !== approvedHash) throw new ExternalPluginError("plugin_changed_after_review", "Папка плагина изменилась во время установки");
    try { await rename(destination, previous); movedPrevious = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    await rename(stage, destination);
    if (movedPrevious && !keepPrevious) await rm(previous, { recursive: true, force: true });
    return { inspection: staged, installedPath: destination, previousPath: movedPrevious && keepPrevious ? previous : null };
  } catch (error) {
    await rm(stage, { recursive: true, force: true }).catch(() => {});
    if (movedPrevious) {
      await rm(destination, { recursive: true, force: true }).catch(() => {});
      await rename(previous, destination).catch(() => {});
    }
    throw error;
  }
}

export async function rollbackPluginInstall(installedPath: string, previousPath: string | null): Promise<void> {
  await rm(installedPath, { recursive: true, force: true });
  if (previousPath) await rename(previousPath, installedPath);
}

export async function finalizePluginInstall(previousPath: string | null): Promise<void> {
  if (previousPath) await rm(previousPath, { recursive: true, force: true });
}

export async function loadExternalPluginModules(pluginsDir: string, reserved: ReadonlySet<string> = RESERVED): Promise<PluginModule[]> {
  await mkdir(pluginsDir, { recursive: true, mode: 0o700 });
  const modules: PluginModule[] = [];
  for (const id of await readdir(pluginsDir).catch(() => [])) {
    if (!ID.test(id) || reserved.has(id)) continue;
    const folder = join(pluginsDir, id);
    try {
      const inspection = await inspectPluginFolder(folder);
      if (inspection.manifest.id !== id) continue;
      modules.push(lazyPluginModule(folder, inspection));
    } catch { /* Invalid packages remain inert and can be removed or replaced. */ }
  }
  return modules;
}

export function lazyPluginModule(folder: string, inspection: PluginFolderInspection): PluginModule {
  const manifest = inspection.manifest;
  let loaded: PluginModule | undefined;
  const wrapper: PluginModule = {
    manifest,
    uiPage: manifest.capabilities.includes("ui-page") ? { navLabel: manifest.name } as PluginModule["uiPage"] : undefined,
    async activate(ctx) {
      const current = await inspectPluginFolder(folder);
      if (current.contentHash !== inspection.contentHash || current.compatibility !== "compatible") {
        throw new ExternalPluginError("plugin_changed_after_review", "Файлы плагина изменились после проверки");
      }
      if (manifest.entries.backend) {
        const path = safePath(folder, manifest.entries.backend);
        const module = await import(`${pathToFileURL(path).href}?v=${inspection.contentHash}`) as { default?: PluginModule };
        const plugin = module.default;
        const runtimeManifest = plugin?.manifest ? parseManifest(plugin.manifest) : null;
        if (!plugin || !runtimeManifest?.ok || runtimeManifest.manifest.id !== manifest.id || JSON.stringify(canonical(runtimeManifest.manifest)) !== JSON.stringify(canonical(manifest))) {
          throw new ExternalPluginError("plugin_runtime_manifest_mismatch", "Загруженный код не совпадает с утверждённым манифестом");
        }
        if (manifest.capabilities.includes("connector") && !plugin.connector) throw new ExternalPluginError("plugin_capability_missing", "Коннектор не реализует заявленные возможности");
        if (manifest.capabilities.includes("llm-provider") && !plugin.llmProvider) throw new ExternalPluginError("plugin_capability_missing", "Провайдер не реализует заявленные возможности");
        loaded = plugin;
        wrapper.connector = plugin.connector;
        wrapper.llmProvider = plugin.llmProvider;
        wrapper.uiPage = plugin.uiPage;
        await plugin.activate?.(ctx);
      }
    },
    async dispose() { await loaded?.dispose?.(); loaded = undefined; },
  };
  return wrapper;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, child]) => [key, canonical(child)]));
}
