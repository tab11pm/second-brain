// Sandboxed: no node:* imports. Bundled into one CJS file, electron stays external.
import { contextBridge, ipcRenderer } from "electron";
import { createCallClient } from "@second-brain/core-host/client";
import type { HostState, SbBridge } from "@second-brain/core-host/bridge";

const calls = createCallClient();
const hostListeners = new Set<(s: HostState) => void>();
let lastHostState: HostState | null = null;

ipcRenderer.on("core-port", (e) => {
  const port = e.ports[0];
  if (!port) return;
  calls.attach({
    send: (msg) => port.postMessage(msg),
    // Setting onmessage also starts the port.
    onMessage: (cb) => {
      port.onmessage = (ev) => cb(ev.data);
      port.start();
    },
    onClose: (cb) => port.addEventListener("close", cb),
  });
});

ipcRenderer.on("host-state", (_e, s: HostState) => {
  lastHostState = s;
  // Pending calls fail before listeners run, so nothing waits on a dead port.
  if (s.state === "stopped") calls.failAll();
  for (const cb of hostListeners) cb(s);
});

const bridge = {
  core: {
    call: calls.call,
    onEvent: calls.onEvent,
    onHostState: (cb) => {
      hostListeners.add(cb);
      if (lastHostState) cb(lastHostState);
      return () => {
        hostListeners.delete(cb);
      };
    },
    restartHost: (mode) => ipcRenderer.invoke("restart-host", mode),
  },
  shell: {
    getCloseAction: () => ipcRenderer.invoke("shell:get-close-action"),
    setCloseAction: (action) => ipcRenderer.invoke("shell:set-close-action", action),
    getMcpConfig: () => ipcRenderer.invoke("shell:get-mcp-config"),
    callMcpTool: (name, args) => ipcRenderer.invoke("shell:call-mcp-tool", name, args),
    saveBackup: () => ipcRenderer.invoke("shell:save-backup"),
    restoreBackup: () => ipcRenderer.invoke("shell:restore-backup"),
    inspectPluginFolder: () => ipcRenderer.invoke("shell:inspect-plugin-folder"),
    installPlugin: (inspectionId) => ipcRenderer.invoke("shell:install-plugin", inspectionId),
    getUiPluginEntry: (pluginId) => ipcRenderer.invoke("shell:get-ui-plugin-entry", pluginId),
  },
} satisfies SbBridge;

contextBridge.exposeInMainWorld("sb", bridge);
