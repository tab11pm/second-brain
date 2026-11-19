// Sandboxed: no node:* imports. Bundled into one CJS file, electron stays external.
import { contextBridge, ipcRenderer } from "electron";
import { createCallClient } from "@second-brain/core-host/client";
import type { HostState, SbBridge } from "@second-brain/core-host/bridge";

const calls = createCallClient();
const hostListeners = new Set<(s: HostState) => void>();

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
      return () => {
        hostListeners.delete(cb);
      };
    },
    restartHost: () => ipcRenderer.invoke("restart-host"),
  },
  shell: {
    getCloseAction: () => ipcRenderer.invoke("shell:get-close-action"),
    setCloseAction: (action) => ipcRenderer.invoke("shell:set-close-action", action),
  },
} satisfies SbBridge;

contextBridge.exposeInMainWorld("sb", bridge);
