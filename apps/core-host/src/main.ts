import { runHost } from "./host";
import type { MainToHost, Wire } from "./protocol";

// Minimal shapes: this package does not depend on `electron`, so its types are declared here.
interface PortMainLike {
  on(ev: "message", cb: (e: { data: unknown }) => void): void;
  on(ev: "close", cb: () => void): void;
  postMessage(msg: unknown): void;
  start(): void;
}
interface ParentPortLike {
  on(ev: "message", cb: (e: { data: unknown; ports: PortMainLike[] }) => void): void;
  postMessage(msg: unknown): void;
}

// Electron provides process.parentPort in a utilityProcess; the Node typings do not declare it.
const parent = (process as unknown as { parentPort: ParentPortLike }).parentPort;

// MessagePortMain only delivers messages after start().
const portWire = (port: PortMainLike): Wire => ({
  send: (msg) => port.postMessage(msg),
  onMessage: (cb) => {
    port.on("message", (e) => cb(e.data));
    port.start();
  },
  onClose: (cb) => port.on("close", cb),
});

runHost({
  send: (m) => parent.postMessage(m),
  onMessage: (cb) =>
    parent.on("message", (e) => cb(e.data as MainToHost, e.ports[0] ? portWire(e.ports[0]) : null)),
  exit: (code) => process.exit(code),
});
