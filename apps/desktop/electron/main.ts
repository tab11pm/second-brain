import { lstat, readFile } from "node:fs/promises";
import { createReadStream, mkdtempSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  MessageChannelMain,
  nativeImage,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
  utilityProcess,
  type IpcMainInvokeEvent,
  type UtilityProcess,
} from "electron";
import type { HostState } from "@second-brain/core-host/bridge";
import type { DatabaseFailureCode, HostToMain, MainToHost } from "@second-brain/core-host/protocol";
import { appResponseHeaders, resolveAppPath, resolvePluginPath } from "./app-protocol";
import { createSecretStore, passwordStoreSwitch } from "./secret-store";
import { readCloseAction, writeCloseAction } from "./shell-settings";
import { strings } from "./strings";
import { getMcpSocketPath, runMcpBridge } from "@second-brain/core-host/mcp";
import { callMcpHost } from "@second-brain/core-host/mcp";
import { MCP_TOOLS, type McpToolName } from "@second-brain/core/mcp/names";
import { getMcpExecutablePath } from "./mcp-executable";
import { removeBridgeProfile, removeStaleBridgeProfiles } from "./bridge-cleanup";
import { grantsPermission, originOf } from "./permissions";

// The build puts this file in dist/electron next to the preload, core-host and renderer folders.
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..");
const APP_ORIGIN = "app://host/";

// Must run before ready: the profile directory comes from the app name.
app.setName(app.isPackaged ? "second-brain" : "second-brain-dev");
const mcpBridgeMode = process.argv.includes("--mcp-bridge");
const defaultProfileDir = app.getPath("userData");
let bridgeProfileDir = "";
if (mcpBridgeMode) {
  bridgeProfileDir = mkdtempSync(join(tmpdir(), "second-brain-bridge-"));
  app.setPath("userData", bridgeProfileDir);
  app.setPath("sessionData", bridgeProfileDir);
  app.disableHardwareAcceleration();
  if (!process.argv.includes("--ozone-platform=headless")) app.commandLine.appendSwitch("ozone-platform", "headless");
}
const passwordStore = passwordStoreSwitch(
  process.platform,
  process.env.XDG_CURRENT_DESKTOP,
  app.commandLine.hasSwitch("password-store"),
);
if (!mcpBridgeMode && passwordStore) app.commandLine.appendSwitch("password-store", passwordStore);
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: "sb-plugin", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// The test flag is honored only outside a packaged build; the sandbox cannot open the lock socket.
const skipLock = !app.isPackaged && process.env.SB_TEST_NO_INSTANCE_LOCK === "1";

let host: UtilityProcess | null = null;
let hostState: HostState | null = null;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let profileDir = "";
let databaseFailure: DatabaseFailureCode | null = null;
let secrets: ReturnType<typeof createSecretStore>;
let snapshotRequestId = 0;
const snapshotPending = new Map<number, (result: SnapshotOperation) => void>();
type PluginOperation =
  | { ok: true; result: { manifest: { id: string; name: string; version: string; description?: string; declaredAccess?: string[] }; compatibility: "compatible" | "incompatible"; issues: string[] } }
  | { ok: true; result: { id: string; name: string; version: string } }
  | { ok: false; code: string; message: string };
let pluginRequestId = 0;
const pluginPending = new Map<number, (result: PluginOperation) => void>();
const pluginInspections = new Map<string, number>();
let restartModePending: "safe" | "normal" | null = null;

type SnapshotOperation =
  | { ok: true; result: import("@second-brain/core-host/protocol").SnapshotResult }
  | { canceled: true }
  | { ok: false; code: string; message: string };

function fromAppFrame(e: IpcMainInvokeEvent): void {
  if (!e.senderFrame?.url.startsWith(APP_ORIGIN)) throw new Error("forbidden sender");
}

function setState(s: HostState): void {
  hostState = s;
  win?.webContents.send("host-state", s);
}

// Each window load gets a fresh channel: the host serves whichever port arrives.
function issuePort(w: BrowserWindow): void {
  if (!host) return;
  const { port1, port2 } = new MessageChannelMain();
  host.postMessage({ type: "port" } satisfies MainToHost, [port1]);
  w.webContents.postMessage("core-port", null, [port2]);
}

function startHost(safeMode = false, reloadRenderer = false): void {
  databaseFailure = null;
  const child = utilityProcess.fork(join(dist, "core-host", "main.mjs"), [], { serviceName: "core-host" });
  host = child;
  child.postMessage({ type: "init", secret: secrets.read(), keyStorage: secrets.storage, dataDir: join(profileDir, "data"), safeMode } satisfies MainToHost);
  child.on("message", (m: HostToMain) => {
    if (m.type === "ready") {
      setState({ state: "running", safeMode: m.safeMode });
      if (reloadRenderer && win) win.webContents.reload();
    } else if (m.type === "fatal") {
      databaseFailure = m.code;
    } else if (m.type === "secret") {
      try {
        secrets.write(m.value);
      } catch (e) {
        console.error(`provider key: write failed (${(e as { code?: string }).code ?? "unknown"})`);
      }
    } else if (m.type === "snapshot-result") {
      const finish = snapshotPending.get(m.requestId);
      if (!finish) return;
      snapshotPending.delete(m.requestId);
      finish(m.ok ? { ok: true, result: m.result } : { ok: false, code: m.error.code, message: m.error.message });
    } else if (m.type === "plugin-inspect-result" || m.type === "plugin-install-result") {
      const finish = pluginPending.get(m.requestId);
      if (!finish) return;
      pluginPending.delete(m.requestId);
      if (!m.ok) finish({ ok: false, code: m.error.code, message: m.error.message });
      else if (m.type === "plugin-inspect-result") finish({ ok: true, result: { ...m.result, compatibility: m.result.compatibility, issues: m.result.issues } });
      else finish({ ok: true, result: m.result });
    }
  });
  child.on("exit", (code) => {
    if (host !== child) return;
    host = null;
    for (const [requestId, finish] of snapshotPending) {
      snapshotPending.delete(requestId);
      finish({ ok: false, code: "host.unavailable", message: "Ядро не запущено" });
    }
    for (const [requestId, finish] of pluginPending) {
      pluginPending.delete(requestId);
      finish({ ok: false, code: "host.unavailable", message: "Ядро не запущено" });
    }
    if (quitting) return;
    if (restartModePending) {
      const mode = restartModePending;
      restartModePending = null;
      startHost(mode === "safe", true);
      return;
    }
    setState({ state: "stopped", code, ...(databaseFailure ? { database: { code: databaseFailure, path: join(profileDir, "data", "second-brain.db") } } : {}) });
  });
}

function showWindow(): void {
  if (!win) {
    createWindow();
    return;
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Esc and the cancel button keep the window open; nothing is saved then.
async function askClose(w: BrowserWindow): Promise<void> {
  let action = readCloseAction(profileDir);
  if (action === null) {
    const { response } = await dialog.showMessageBox(w, {
      type: "question",
      title: strings.closeTitle,
      message: strings.closeMessage,
      buttons: [strings.closeStay, strings.closeQuit, strings.closeCancel],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 2) return;
    action = response === 0 ? "background" : "quit";
    writeCloseAction(profileDir, action);
  }
  if (action === "quit") {
    app.quit();
  } else {
    createTray();
    w.destroy();
  }
}

function createWindow(): void {
  const w = new BrowserWindow({
    width: 1280,
    height: 800,
    autoHideMenuBar: true,
    icon: join(here, "assets", "icon.png"),
    minWidth: 1024,
    minHeight: 700,
    // Own title bar in the page (TitleBar); the system window buttons are drawn over its right edge.
    // Transparent backing: the page's background glow shows behind the buttons, as in the approved design.
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#00000000", symbolColor: "#F5F6FF", height: 48 },
    backgroundColor: "#0F1324",
    webPreferences: {
      preload: join(here, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win = w;
  w.on("closed", () => {
    if (win === w) win = null;
  });
  w.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    void askClose(w);
  });
  w.webContents.on("did-finish-load", () => {
    // The page may have missed the last state while it was loading.
    if (hostState) w.webContents.send("host-state", hostState);
    issuePort(w);
  });
  w.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(APP_ORIGIN)) e.preventDefault();
  });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) void shell.openExternal(url);
    return { action: "deny" };
  });
  void w.loadURL(`${APP_ORIGIN}index.html`);
}

// Made on the first background close: the tray crashes headless Electron here, and nothing needs it before then.
function createTray(): void {
  if (tray) return;
  const icon = nativeImage.createFromPath(join(here, "assets", "tray.png"));
  if (icon.isEmpty()) console.error("tray icon missing");
  tray = new Tray(icon);
  tray.setToolTip(strings.appMenu);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: strings.trayOpen, click: showWindow },
      { label: strings.trayQuit, click: () => app.quit() },
    ]),
  );
}

function start(): void {
  profileDir = app.getPath("userData");
  // Only a clipboard write from the app's own main frame is granted (permissions.ts); every other request is denied.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) =>
    cb(grantsPermission({ permission, origin: originOf(details.requestingUrl), isMainFrame: details.isMainFrame })),
  );
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) =>
    grantsPermission({ permission, origin: originOf(requestingOrigin), isMainFrame: details.isMainFrame }),
  );
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: strings.appMenu,
        submenu: [{ label: strings.trayQuit, accelerator: "CmdOrCtrl+Q", click: () => app.quit() }],
      },
    ]),
  );
  secrets = createSecretStore({
    dir: profileDir,
    safe: safeStorage,
    platform: process.platform,
    log: (line) => console.error(line),
  });
  protocol.handle("app", async (req) => {
    const file = resolveAppPath(join(dist, "renderer"), req.url);
    if (!file) return new Response(null, { status: 404 });
    try {
      const content = await readFile(file);
      return new Response(content, { headers: appResponseHeaders(file, content) });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  protocol.handle("sb-plugin", async (req) => {
    const file = resolvePluginPath(join(profileDir, "plugins"), req.url);
    if (!file) return new Response("forbidden", { status: 403 });
    const root = join(profileDir, "plugins", new URL(req.url).hostname);
    try {
      let cursor = root;
      const rootStat = await lstat(cursor);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return new Response("forbidden", { status: 403 });
      const relative = file.slice(root.length).split(/[\\/]/).filter(Boolean);
      for (const segment of relative) {
        cursor = join(cursor, segment);
        const stat = await lstat(cursor);
        if (stat.isSymbolicLink()) return new Response("forbidden", { status: 403 });
      }
      const content = await readFile(file);
      const headers = appResponseHeaders(file, content);
      headers["Access-Control-Allow-Origin"] = "*";
      return new Response(content, { headers });
    } catch {
      return new Response("not found", { status: 404 });
    }
  });
  ipcMain.handle("restart-host", (e, mode: unknown) => {
    fromAppFrame(e);
    if (mode !== undefined && mode !== "safe" && mode !== "normal") throw new Error("invalid restart mode");
    if (!win) return;
    if (host && mode === "normal" && hostState?.state === "running" && hostState.safeMode && !restartModePending) {
      restartModePending = "normal";
      host.postMessage({ type: "stop" } satisfies MainToHost);
      setTimeout(() => {
        if (restartModePending === "normal" && host) host.kill();
      }, 5000).unref();
      return;
    }
    if (host) return;
    startHost(mode === "safe", true);
  });
  ipcMain.handle("shell:get-close-action", (e) => {
    fromAppFrame(e);
    return readCloseAction(profileDir);
  });
  ipcMain.handle("shell:set-close-action", (e, action: unknown) => {
    fromAppFrame(e);
    if (action !== "background" && action !== "quit") throw new Error("invalid close action");
    writeCloseAction(profileDir, action);
  });
  ipcMain.handle("shell:get-mcp-config", (e) => {
    fromAppFrame(e);
    const executablePath = getMcpExecutablePath({ packaged: app.isPackaged, executablePath: process.execPath, appImagePath: process.env.APPIMAGE, appDir: process.env.APPDIR });
    const args = [...(!app.isPackaged ? [dist] : []), "--mcp-bridge", "--profile-dir", profileDir, "--ozone-platform=headless"];
    return JSON.stringify({ mcpServers: { "second-brain": { command: executablePath, args } } }, null, 2);
  });
  ipcMain.handle("shell:call-mcp-tool", async (e, name: unknown, args: unknown) => {
    fromAppFrame(e);
    if (typeof name !== "string" || !MCP_TOOLS.includes(name as McpToolName) || args === null || typeof args !== "object" || Array.isArray(args)) {
      throw new Error("invalid MCP request");
    }
    return callMcpHost(name as McpToolName, args as Record<string, unknown>, getMcpSocketPath(join(profileDir, "data")));
  });
  ipcMain.handle("shell:save-backup", async (e) => {
    fromAppFrame(e);
    const choice = await dialog.showSaveDialog(win!, {
      title: "Сохранить резервную копию",
      defaultPath: join(app.getPath("documents"), `second-brain-${new Date().toISOString().slice(0, 10)}.sqlite`),
      filters: [{ name: "SQLite backup", extensions: ["sqlite", "db"] }],
    });
    return choice.canceled || !choice.filePath ? { canceled: true } : requestSnapshot("save", choice.filePath);
  });
  ipcMain.handle("shell:restore-backup", async (e) => {
    fromAppFrame(e);
    const choice = await dialog.showOpenDialog(win!, {
      title: "Восстановить резервную копию",
      properties: ["openFile"],
      filters: [{ name: "SQLite backup", extensions: ["sqlite", "db"] }],
    });
    const path = choice.filePaths[0];
    if (choice.canceled || !path) return { canceled: true };
    const confirmation = await dialog.showMessageBox(win!, {
      type: "warning", title: "Восстановление данных", message: "Текущая база будет заменена. Перед заменой приложение создаст аварийную копию.",
      buttons: ["Отмена", "Восстановить"], defaultId: 0, cancelId: 0,
    });
    return confirmation.response === 1 ? requestSnapshot("restore", path) : { canceled: true };
  });
  ipcMain.handle("shell:inspect-plugin-folder", async (e) => {
    fromAppFrame(e);
    const choice = await dialog.showOpenDialog(win!, { title: "Выберите папку плагина", properties: ["openDirectory"] });
    const path = choice.filePaths[0];
    if (choice.canceled || !path) return { canceled: true };
    const inspectionId = randomUUID();
    const result = await requestPlugin({ type: "plugin-inspect", requestId: ++pluginRequestId, inspectionId, path });
    if (!result.ok) return result;
    if (!("manifest" in result.result)) return { ok: false, code: "plugin.inspect_failed", message: "Не удалось проверить плагин" };
    if (result.result.compatibility !== "compatible") return { ok: false, code: "plugin.incompatible", message: result.result.issues.join("\n") || "Плагин несовместим" };
    pluginInspections.set(inspectionId, Date.now() + 5 * 60 * 1000);
    return { ok: true, inspectionId, ...result.result };
  });
  ipcMain.handle("shell:install-plugin", async (e, inspectionId: unknown) => {
    fromAppFrame(e);
    if (typeof inspectionId !== "string" || !/^[0-9a-f-]{36}$/i.test(inspectionId) || (pluginInspections.get(inspectionId) ?? 0) <= Date.now()) {
      return { ok: false, code: "plugin.inspection_invalid", message: "Проверка плагина устарела" };
    }
    pluginInspections.delete(inspectionId);
    const result = await requestPlugin({ type: "plugin-install", requestId: ++pluginRequestId, inspectionId });
    if (result.ok && "id" in result.result) return result;
    return result.ok ? { ok: false, code: "plugin.install_failed", message: "Не удалось установить плагин" } : result;
  });
  ipcMain.handle("shell:get-ui-plugin-entry", async (e, pluginId: unknown) => {
    fromAppFrame(e);
    if (typeof pluginId !== "string" || !/^[a-z0-9][a-z0-9.-]{1,63}$/.test(pluginId)) return null;
    return getUiPluginEntry(pluginId);
  });
  startHost();
  createWindow();
}

function requestSnapshot(action: "save" | "restore", path: string): Promise<SnapshotOperation> {
  if (!host) return Promise.resolve({ ok: false, code: "host.unavailable", message: "Ядро не запущено" });
  const requestId = ++snapshotRequestId;
  return new Promise((resolve) => {
    snapshotPending.set(requestId, resolve);
    host!.postMessage({ type: "snapshot", requestId, action, path } satisfies MainToHost);
  });
}

function requestPlugin(message: Extract<MainToHost, { type: "plugin-inspect" | "plugin-install" }>): Promise<PluginOperation> {
  if (!host) return Promise.resolve({ ok: false, code: "host.unavailable", message: "Ядро не запущено" });
  return new Promise((resolve) => {
    pluginPending.set(message.requestId, resolve);
    host!.postMessage(message);
  });
}

function readBridgeProfile(fallback: string): string {
  const index = process.argv.indexOf("--profile-dir");
  const configured = index >= 0 ? process.argv[index + 1] : undefined;
  return configured && configured.length > 0 ? configured : fallback;
}

async function getUiPluginEntry(pluginId: string): Promise<{ id: string; navLabel: string; url: string; stylesUrl?: string } | null> {
  const pluginDir = join(profileDir, "plugins", pluginId);
  try {
    const rootStat = await lstat(pluginDir);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return null;
    const manifestPath = join(pluginDir, "plugin.json");
    const manifestStat = await lstat(manifestPath);
    if (manifestStat.isSymbolicLink() || !manifestStat.isFile() || manifestStat.size > 256 * 1024) return null;
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      id?: unknown; name?: unknown; capabilities?: unknown; entries?: { ui?: unknown; uiStyles?: unknown };
    };
    if (manifest.id !== pluginId || typeof manifest.name !== "string" || !Array.isArray(manifest.capabilities) || !manifest.capabilities.includes("ui-page")) return null;
    const uiEntry = safePluginEntry(manifest.entries?.ui);
    const stylesEntry = safePluginEntry(manifest.entries?.uiStyles);
    if (!uiEntry || !/\.(?:m?js)$/.test(uiEntry) || (manifest.entries?.uiStyles !== undefined && !stylesEntry)) return null;
    const uiUrl = `sb-plugin://${pluginId}/${uiEntry.split("/").map(encodeURIComponent).join("/")}`;
    if (!(await pluginFileIsSafe(pluginDir, uiEntry))) return null;
    let stylesUrl: string | undefined;
    if (stylesEntry) {
      if (!(await pluginFileIsSafe(pluginDir, stylesEntry))) return null;
      stylesUrl = `sb-plugin://${pluginId}/${stylesEntry.split("/").map(encodeURIComponent).join("/")}`;
    }
    return { id: pluginId, navLabel: manifest.name, url: uiUrl, ...(stylesUrl ? { stylesUrl } : {}) };
  } catch {
    return null;
  }
}

function safePluginEntry(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.startsWith("/") || /[\\\0]/.test(value)) return null;
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return value;
}

async function pluginFileIsSafe(pluginDir: string, entry: string): Promise<boolean> {
  let current = pluginDir;
  const parts = entry.split("/");
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) return false;
    if (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) return false;
  }
  return true;
}

// Closing the last window keeps the app alive: the tray or a second launch brings it back.
app.on("window-all-closed", () => {});

app.on("before-quit", (e) => {
  quitting = true;
  const child = host;
  if (!child) return;
  e.preventDefault();
  child.postMessage({ type: "stop" } satisfies MainToHost);
  // SIGTERM stays pending on a stopped process; only SIGKILL ends it.
  const kill = setTimeout(() => {
    try {
      if (child.pid !== undefined) process.kill(child.pid, "SIGKILL");
    } catch {
      // Already gone; the exit listener below finishes the quit.
    }
  }, 5000);
  child.once("exit", () => {
    clearTimeout(kill);
    app.quit();
  });
});

if (mcpBridgeMode) {
  void app.whenReady().then(async () => {
    if (process.platform === "win32") void removeStaleBridgeProfiles(tmpdir());
    let code = 0;
    try {
      // On Windows Electron replaces process.stdin with an empty stream that is already at EOF, so fd 0 is read directly.
      const input = process.platform === "win32" ? createReadStream("", { fd: 0, autoClose: false }) : process.stdin;
      await runMcpBridge(input, process.stdout, getMcpSocketPath(join(readBridgeProfile(defaultProfileDir), "data")));
    } catch (error) {
      console.error(`MCP bridge failed: ${(error as Error).message}`);
      code = 1;
    }
    await removeBridgeProfile(bridgeProfileDir);
    app.exit(code);
  });
} else if (!skipLock && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  void app.whenReady().then(start);
}
