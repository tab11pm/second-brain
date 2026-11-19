import openaiCompatible from "@second-brain/plugin-openai-compatible";
import { createCore, createMemoryRepository, type Core, type CoreDeps } from "@second-brain/core";
import { SbError, toSerializedError, type ReadonlyFs } from "@second-brain/plugin-sdk";
import { broadcastEvents, serveCore } from "./channel-server";
import { coreClientSchemas } from "./schemas";
import type { HostToMain, MainToHost, Wire } from "./protocol";

export interface HostIo {
  send(m: HostToMain): void;
  onMessage(cb: (m: MainToHost, port: Wire | null) => void): void;
  exit(code: number): void;
}

interface Live {
  core: Core;
  bc: ReturnType<typeof broadcastEvents>;
}

// Names and error codes only: a line may never carry arguments or the key.
const log = (line: string) => console.error(line);

// shortcut: настоящий адаптер FS — в S2-3
const unavailable = async (): Promise<never> => {
  throw new SbError({ code: "fs.unavailable", message: "Файловая система недоступна", retryable: false });
};
const fs: ReadonlyFs = { list: unavailable, stat: unavailable, readText: unavailable };

const defaultMakeCore = (secrets: CoreDeps["secrets"]) =>
  createCore({
    repo: createMemoryRepository(),
    fs,
    fetch,
    now: () => new Date(),
    platform: process.platform === "win32" ? "win32" : "linux",
    bundled: [openaiCompatible],
    installCandidates: [],
    secrets,
  });

export function runHost(
  io: HostIo,
  o: { tickMs?: number; makeCore?: (secrets: CoreDeps["secrets"]) => Promise<Core> } = {},
): void {
  const tickMs = o.tickMs ?? 500;
  const makeCore = o.makeCore ?? defaultMakeCore;

  let started = false;
  let stopped = false;
  let live: Live | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> = Promise.resolve();
  // Ports may arrive while the core is still being created; they wait here.
  let onLive: (l: Live) => void = () => {};
  const whenLive = new Promise<Live>((resolve) => (onLive = resolve));

  const schedule = (core: Core) => {
    timer = setTimeout(() => {
      inFlight = core
        .tick()
        .catch((e: unknown) => log(`tick failed: ${toSerializedError(e).code}`))
        .then(() => {
          if (!stopped) schedule(core);
        });
    }, tickMs);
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
    const core = await makeCore(secrets);
    if (stopped) return;
    live = { core, bc: broadcastEvents(core) };
    io.send({ type: "ready" });
    onLive(live);
    schedule(core);
  };

  const serve = async (wire: Wire) => {
    const { core, bc } = await whenLive;
    serveCore(wire, core, coreClientSchemas, log);
    bc.add(wire);
  };

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    await inFlight;
    live?.bc.stop();
    // Plugins get their dispose hook; a failure must not keep the app from quitting.
    if (live) {
      try {
        await live.core.dispose();
      } catch (e) {
        log(`dispose failed: ${toSerializedError(e).code}`);
      }
    }
    io.exit(0);
  };

  io.onMessage((m, port) => {
    if (m.type === "init") {
      if (started) return;
      started = true;
      start(m).catch((e: unknown) => {
        log(`core failed to start: ${toSerializedError(e).code}`);
        io.exit(1);
      });
    } else if (m.type === "port") {
      if (port) void serve(port);
    } else {
      void stop();
    }
  });
}
