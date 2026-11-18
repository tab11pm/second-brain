import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
import type { HostToMain, MainToHost } from "@second-brain/core-host/protocol";
import { appHeaders, resolveAppPath } from "./app-protocol";
import { createSecretStore, passwordStoreSwitch } from "./secret-store";
import { readCloseAction, writeCloseAction } from "./shell-settings";
import { strings } from "./strings";

// The build puts this file in dist/electron next to the preload, core-host and renderer folders.
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "..");
const APP_ORIGIN = "app://host/";

// Must run before ready: the profile directory comes from the app name.
app.setName(app.isPackaged ? "second-brain" : "second-brain-dev");
const passwordStore = passwordStoreSwitch(
  process.platform,
  process.env.XDG_CURRENT_DESKTOP,
  app.commandLine.hasSwitch("password-store"),
);
if (passwordStore) app.commandLine.appendSwitch("password-store", passwordStore);
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The test flag is honored only outside a packaged build; the sandbox cannot open the lock socket.
const skipLock = !app.isPackaged && process.env.SB_TEST_NO_INSTANCE_LOCK === "1";

let host: UtilityProcess | null = null;
let hostState: HostState | null = null;
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let profileDir = "";
let secrets: ReturnType<typeof createSecretStore>;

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

function startHost(): void {
  const child = utilityProcess.fork(join(dist, "core-host", "main.mjs"), [], { serviceName: "core-host" });
  host = child;
  child.postMessage({ type: "init", secret: secrets.read(), keyStorage: secrets.storage } satisfies MainToHost);
  child.on("message", (m: HostToMain) => {
    if (m.type === "ready") {
      setState({ state: "running" });
    } else if (m.type === "secret") {
      try {
        secrets.write(m.value);
      } catch (e) {
        console.error(`provider key: write failed (${(e as { code?: string }).code ?? "unknown"})`);
      }
    }
  });
  child.on("exit", (code) => {
    if (host !== child) return;
    host = null;
    if (!quitting) setState({ state: "stopped", code });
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
    minWidth: 1024,
    minHeight: 700,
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
  // Nothing in the page may ask for a permission (notifications, camera, location, ...) and get it.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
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
      return new Response(await readFile(file), { headers: appHeaders(file) });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
  ipcMain.handle("restart-host", (e) => {
    fromAppFrame(e);
    if (host || !win) return;
    startHost();
    issuePort(win);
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
  startHost();
  createWindow();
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

if (!skipLock && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showWindow);
  void app.whenReady().then(start);
}
