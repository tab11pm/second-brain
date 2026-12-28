import type { Core, CoreDeps } from "@second-brain/core";
import { createCore } from "@second-brain/core";
import { setup } from "@second-brain/core/testing";
import type { CoreEvent } from "@second-brain/plugin-sdk";
import { SbError } from "@second-brain/plugin-sdk";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { bundledPlugins, runHost, type HostIo } from "./host";
import type { HostToMain, MainToHost, Wire } from "./protocol";

const STATUS = { state: "ready" };

function fakeIo() {
  const sent: HostToMain[] = [];
  const exit = vi.fn<(code: number) => void>();
  let handler: (m: MainToHost, port: Wire | null) => void = () => {};
  const io: HostIo = {
    send: (m) => sent.push(m),
    onMessage: (cb) => {
      handler = cb;
    },
    exit,
  };
  return {
    io,
    sent,
    exit,
    deliver: (m: MainToHost, port: Wire | null = null) => handler(m, port),
  };
}

function fakeCore(overrides: Record<string, unknown> = {}) {
  let listener: (e: CoreEvent) => void = () => {};
  const core = {
    tick: vi.fn(async () => {}),
    dispose: vi.fn(async () => {}),
    getStatus: vi.fn(async () => STATUS),
    subscribe: vi.fn((cb: (e: CoreEvent) => void) => {
      listener = cb;
      return () => {};
    }),
    ...overrides,
  } as unknown as Core;
  return { core, emit: (e: CoreEvent) => listener(e), dispose: core.dispose as unknown as ReturnType<typeof vi.fn> };
}

function fakeWire() {
  return {
    send: vi.fn<(msg: unknown) => void>(),
    onMessage: vi.fn<(cb: (msg: unknown) => void) => void>(),
    onClose: vi.fn<(cb: () => void) => void>(),
  };
}

const init = (keyStorage: "system" | "memory" = "memory", secret: string | null = null): Extract<MainToHost, { type: "init" }> => ({
  type: "init",
  secret,
  keyStorage,
  dataDir: "/tmp/second-brain-test/data",
});

// Keep the tick timer out of the way unless a test needs it.
const LONG = 1_000_000;
const fakeMcp = async () => ({ socketPath: "/tmp/fake.sock", close: async () => {} });

describe("runHost", () => {
  test("waits for init before creating the core", async () => {
    const { io, sent, deliver } = fakeIo();
    const { core } = fakeCore();
    const makeCore = vi.fn(async () => core);
    runHost(io, { makeCore, makeMcp: fakeMcp, tickMs: LONG });
    expect(makeCore).not.toHaveBeenCalled();

    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: false }));
    expect(makeCore).toHaveBeenCalledOnce();
    expect(makeCore).toHaveBeenCalledWith(expect.anything(), "/tmp/second-brain-test/data", false);
    deliver({ type: "stop" });
  });

  test("starts safe mode when requested and reports it as ready", async () => {
    const { io, sent, deliver } = fakeIo();
    const { core } = fakeCore();
    const makeCore = vi.fn(async () => core);
    runHost(io, { makeCore, makeMcp: fakeMcp, tickMs: LONG });
    deliver({ ...init(), safeMode: true });
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: true }));
    expect(makeCore).toHaveBeenCalledWith(expect.anything(), "/tmp/second-brain-test/data", true);
    deliver({ type: "stop" });
  });

  test("sends only the database failure code before exiting on startup failure", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { io, sent, exit, deliver } = fakeIo();
      runHost(io, { makeCore: async () => { throw new SbError({ code: "db_corrupt", message: "private path /home/user/db", retryable: false }); }, makeMcp: fakeMcp, tickMs: LONG });
      deliver(init());
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
      expect(sent).toContainEqual({ type: "fatal", code: "db_corrupt" });
      expect(JSON.stringify(sent)).not.toContain("/home/user/db");
    } finally {
      errors.mockRestore();
    }
  });

  test("sends secret to main only for system storage", async () => {
    const captured: CoreDeps["secrets"][] = [];
    const makeCore = async (secrets: CoreDeps["secrets"]) => {
      captured.push(secrets);
      secrets.set("sk-new");
      return fakeCore().core;
    };

    const system = fakeIo();
    runHost(system.io, { makeCore, makeMcp: fakeMcp, tickMs: LONG });
    system.deliver(init("system", "sk-old"));
    await vi.waitFor(() => expect(system.sent).toContainEqual({ type: "ready", safeMode: false }));
    expect(system.sent).toContainEqual({ type: "secret", value: "sk-new" });
    expect(captured[0]?.storage).toBe("system");
    expect(captured[0]?.get()).toBe("sk-new");
    system.deliver({ type: "stop" });

    const memory = fakeIo();
    runHost(memory.io, { makeCore, makeMcp: fakeMcp, tickMs: LONG });
    memory.deliver(init("memory", "sk-old"));
    await vi.waitFor(() => expect(memory.sent).toContainEqual({ type: "ready", safeMode: false }));
    expect(memory.sent.filter((m) => m.type === "secret")).toEqual([]);
    expect(captured[1]?.storage).toBe("memory");
    expect(captured[1]?.get()).toBe("sk-new");
    memory.deliver({ type: "stop" });
  });

  test("stop waits for the running ticks of both lanes and exits 0", async () => {
    const finish: (() => void)[] = [];
    const tick = vi.fn<(type?: string) => Promise<void>>(() => new Promise<void>((resolve) => finish.push(resolve)));
    const { core } = fakeCore({ tick });
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: 1 });

    deliver(init());
    await vi.waitFor(() => expect(new Set(tick.mock.calls.map((call) => call[0]))).toEqual(new Set(["card", "import"])));
    deliver({ type: "stop" });
    const ticksAtStop = tick.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).not.toHaveBeenCalled();

    finish.forEach((done) => done());
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tick).toHaveBeenCalledTimes(ticksAtStop);
    expect(sent).toContainEqual({ type: "ready", safeMode: false });
  });

  test("the card lane is ticked again while an earlier card tick is pending, and stop waits for it", async () => {
    const finish: (() => void)[] = [];
    const tick = vi.fn((type?: string) => (type === "card" ? new Promise<void>((resolve) => finish.push(resolve)) : Promise.resolve()));
    const { core } = fakeCore({ tick });
    const { io, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: 1, syncMs: LONG });

    deliver(init());
    await vi.waitFor(() => expect(finish.length).toBeGreaterThanOrEqual(2));
    deliver({ type: "stop" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).not.toHaveBeenCalled();

    finish.forEach((done) => done());
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    const cardTicks = tick.mock.calls.filter(([type]) => type === "card").length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tick.mock.calls.filter(([type]) => type === "card")).toHaveLength(cardTicks);
  });

  test("a long card does not stop the import loop", async () => {
    let releaseCard: () => void = () => {};
    const cardDone = new Promise<void>((resolve) => (releaseCard = resolve));
    const tick = vi.fn(async (type?: string) => (type === "card" ? cardDone : undefined));
    const { core } = fakeCore({ tick });
    const { io, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: 1, syncMs: LONG });

    deliver(init());
    await vi.waitFor(() => expect(tick.mock.calls.filter(([type]) => type === "import").length).toBeGreaterThanOrEqual(3));
    expect(tick.mock.calls.filter(([type]) => type === "card").length).toBeGreaterThanOrEqual(1);
    deliver({ type: "stop" });
    releaseCard();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  test("the periodic sync does not wait behind a long card", async () => {
    let releaseCard: () => void = () => {};
    const cardDone = new Promise<void>((resolve) => (releaseCard = resolve));
    const tick = vi.fn(async (type?: string) => (type === "card" ? cardDone : undefined));
    const runSync = vi.fn(async () => {});
    const { core } = fakeCore({ tick, runSync });
    const { io, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: LONG, syncMs: 1 });

    deliver(init());
    await vi.waitFor(() => expect(runSync).toHaveBeenCalled());
    deliver({ type: "stop" });
    releaseCard();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  test("stop waits for both lanes and for the sync", async () => {
    const gates = new Map<string, Promise<void>>();
    const open = new Map<string, () => void>();
    const gate = (key: string) => {
      if (!gates.has(key)) gates.set(key, new Promise<void>((resolve) => open.set(key, resolve)));
      return gates.get(key)!;
    };
    const tick = vi.fn((type?: string) => gate(type ?? "all"));
    const runSync = vi.fn(() => gate("sync"));
    const { core } = fakeCore({ tick, runSync });
    const { io, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: 1, syncMs: 1 });

    deliver(init());
    await vi.waitFor(() => expect(runSync).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(tick.mock.calls.length).toBeGreaterThanOrEqual(2));
    deliver({ type: "stop" });
    const ticksAtStop = tick.mock.calls.length;
    open.get("import")!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    open.get("card")!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).not.toHaveBeenCalled();
    open.get("sync")!();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(tick).toHaveBeenCalledTimes(ticksAtStop);
  });

  test("stop disposes the core before exit", async () => {
    const { core, dispose } = fakeCore();
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: LONG });
    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: false }));
    deliver({ type: "stop" });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(dispose).toHaveBeenCalledOnce();
    expect(dispose.mock.invocationCallOrder[0]).toBeLessThan(exit.mock.invocationCallOrder[0] ?? Infinity);
  });

  test("a failing dispose still exits 0", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { core, dispose } = fakeCore({ dispose: vi.fn(async () => Promise.reject(new Error("plugin boom"))) });
      const { io, sent, exit, deliver } = fakeIo();
      runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: LONG });
      deliver(init());
      await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: false }));
      deliver({ type: "stop" });
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
      expect(dispose).toHaveBeenCalledOnce();
      expect(errors).toHaveBeenCalledWith("dispose failed: internal");
      expect(JSON.stringify(errors.mock.calls)).not.toContain("plugin boom");
    } finally {
      errors.mockRestore();
    }
  });

  test("a second stop is ignored", async () => {
    const { core, dispose } = fakeCore();
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: LONG });
    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: false }));
    deliver({ type: "stop" });
    deliver({ type: "stop" });
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });

  test("serves a port after init", async () => {
    const { core, emit } = fakeCore();
    const { io, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: fakeMcp, tickMs: LONG });
    deliver(init());
    const wire = fakeWire();
    deliver({ type: "port" }, wire);
    await vi.waitFor(() => expect(wire.onMessage).toHaveBeenCalledOnce());

    const onMessage = wire.onMessage.mock.calls[0]?.[0];
    await onMessage?.({ id: 1, method: "getStatus", args: [] });
    expect(wire.send).toHaveBeenCalledWith({ id: 1, ok: true, value: STATUS });

    const event: CoreEvent = { type: "job.changed", jobId: "j1" };
    emit(event);
    expect(wire.send).toHaveBeenCalledWith({ event });
    deliver({ type: "stop" });
  });

  test("handles snapshot controls once and closes MCP before disposing core", async () => {
    const order: string[] = [];
    const saveSnapshot = vi.fn(async () => ({ sizeBytes: 123, createdAt: "2026-12-09T10:00:00.000Z" }));
    const { core } = fakeCore({ saveSnapshot, dispose: vi.fn(async () => { order.push("dispose"); }) });
    const close = vi.fn(async () => { order.push("mcp-close"); });
    const { io, sent, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, makeMcp: async () => ({ socketPath: "/tmp/fake.sock", close }), tickMs: LONG });
    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready", safeMode: false }));
    const request = { type: "snapshot" as const, requestId: 7, action: "save" as const, path: "/tmp/backup.db" };
    deliver(request);
    deliver(request);
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "snapshot-result", requestId: 7, ok: true, result: { sizeBytes: 123, createdAt: "2026-12-09T10:00:00.000Z" } }));
    expect(saveSnapshot).toHaveBeenCalledOnce();
    deliver({ type: "stop" });
    await vi.waitFor(() => expect(order).toEqual(["mcp-close", "dispose"]));
  });

  test("a port that arrives while the core is being created is served once it is ready", async () => {
    const { core } = fakeCore();
    const { io, deliver } = fakeIo();
    let finishCreate: (c: Core) => void = () => {};
    runHost(io, { makeCore: () => new Promise<Core>((resolve) => (finishCreate = resolve)), makeMcp: fakeMcp, tickMs: LONG });
    deliver(init());
    const wire = fakeWire();
    deliver({ type: "port" }, wire);
    expect(wire.onMessage).not.toHaveBeenCalled();

    finishCreate(core);
    await vi.waitFor(() => expect(wire.onMessage).toHaveBeenCalledOnce());
    deliver({ type: "stop" });
  });

  test("disposes a core that finishes creating after stop", async () => {
    let finishCreate: (c: Core) => void = () => {};
    const { core, dispose } = fakeCore();
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: () => new Promise<Core>((resolve) => (finishCreate = resolve)), makeMcp: fakeMcp, tickMs: LONG });
    deliver(init());
    deliver({ type: "stop" });
    finishCreate(core);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(dispose).toHaveBeenCalledOnce();
    expect(sent).not.toContainEqual({ type: "ready" });
  });

  test("persists provider settings through the default host across reopen", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "second-brain-host-"));
    const settings = { baseUrl: "https://llm.example", model: "persisted-model", timeoutMs: 30_000, maxInputChars: 2000, tokenLimit: null, tariff: null };
    const start = () => {
      const state = fakeIo();
      runHost(state.io, { tickMs: LONG, makeMcp: fakeMcp });
      state.deliver({ ...init(), dataDir });
      return state;
    };
    const request = async (state: ReturnType<typeof fakeIo>, method: string, args: unknown[]) => {
      const wire = fakeWire();
      state.deliver({ type: "port" }, wire);
      await vi.waitFor(() => expect(wire.onMessage).toHaveBeenCalledOnce());
      const onMessage = wire.onMessage.mock.calls[0]?.[0];
      const id = 1;
      await onMessage?.({ id, method, args });
      await vi.waitFor(() => expect(wire.send).toHaveBeenCalledWith(expect.objectContaining({ id, ok: true })));
      return wire.send.mock.calls.at(-1)?.[0] as { value: unknown };
    };
    try {
      const first = start();
      await vi.waitFor(() => expect(first.sent).toContainEqual({ type: "ready", safeMode: false }));
      await request(first, "saveProviderSettings", [settings]);
      first.deliver({ type: "stop" });
      await vi.waitFor(() => expect(first.exit).toHaveBeenCalledWith(0));

      const second = start();
      await vi.waitFor(() => expect(second.sent).toContainEqual({ type: "ready", safeMode: false }));
      expect(await request(second, "getProviderSettings", [])).toMatchObject({ value: { model: "persisted-model" } });
      second.deliver({ type: "stop" });
      await vi.waitFor(() => expect(second.exit).toHaveBeenCalledWith(0));
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test("imports selected Codex sessions from a temporary real source root", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "second-brain-import-"));
    const codexHome = mkdtempSync(join(tmpdir(), "second-brain-codex-"));
    const sessionDir = join(codexHome, "sessions", "2026", "12", "09");
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(join(sessionDir, "rollout-fixture.jsonl"), [
      JSON.stringify({ type: "session_meta", payload: { id: "fixture-session", cwd: "/tmp/work", timestamp: "2026-12-09T10:00:00Z" } }),
      JSON.stringify({ type: "response_item", payload: { id: "fixture-message", type: "message", role: "user", content: [{ type: "input_text", text: "Durable fixture query without any secret." }] } }),
    ].join("\n") + "\n");
    const previousCodexHome = process.env.CODEX_HOME;
    process.env.CODEX_HOME = codexHome;
    const state = fakeIo();
    runHost(state.io, { tickMs: 2, makeMcp: fakeMcp });
    state.deliver({ ...init(), dataDir });
    const call = async (method: string, args: unknown[] = []) => {
      const wire = fakeWire();
      state.deliver({ type: "port" }, wire);
      await vi.waitFor(() => expect(wire.onMessage).toHaveBeenCalledOnce());
      const handler = wire.onMessage.mock.calls[0]?.[0];
      await handler?.({ id: 1, method, args });
      await vi.waitFor(() => expect(wire.send).toHaveBeenCalledWith(expect.objectContaining({ id: 1, ok: true })));
      return (wire.send.mock.calls.at(-1)?.[0] as { value: unknown }).value;
    };
    try {
      await vi.waitFor(() => expect(state.sent).toContainEqual({ type: "ready", safeMode: false }));
      const sources = await call("listSources") as { id: string; pluginId: string }[];
      const source = sources.find((item) => item.pluginId === "codex");
      expect(source).toBeDefined();
      await call("runSync", [{ sourceId: source!.id }]);
      const projects = await call("listProjects") as { id: string; canonicalPath: string | null; sessions: { externalId: string }[] }[];
      const project = projects.find((item) => item.canonicalPath === "/tmp/work");
      expect(project?.sessions.map((session) => session.externalId)).toContain("fixture-session");
      await call("updateProjectSelection", [project!.id, { selected: true, importFrom: null, exclusions: [] }]);
      await call("runSync", [{ sourceId: source!.id }]);
      await vi.waitFor(async () => {
        const page = await call("search", [{ text: "durable" }]) as { items: unknown[] };
        expect(page.items.length).toBeGreaterThan(0);
      });
      const records = await call("search", [{ text: "durable" }]) as { items: { text?: string }[] };
      expect(JSON.stringify(records)).toContain("Durable fixture query");
    } finally {
      state.deliver({ type: "stop" });
      await vi.waitFor(() => expect(state.exit).toHaveBeenCalledWith(0));
      if (previousCodexHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousCodexHome;
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(codexHome, { recursive: true, force: true });
    }
  });
});

describe("bundled codex provider", () => {
  const SETTINGS = { pluginId: "openai-compatible", baseUrl: "https://llm.example", model: "demo-model", apiKey: "sk-demo-not-a-real-key-0000", timeoutMs: 30_000, maxInputChars: 2000, tokenLimit: null, tariff: null };

  test("a new profile lists codex-provider enabled and has no active provider yet", async () => {
    const { deps } = setup();
    const core = await createCore({ ...deps, bundled: bundledPlugins() });
    expect((await core.listPlugins()).find((p) => p.id === "codex-provider")).toMatchObject({ state: "enabled", builtIn: true });
    expect((await core.getProviderSettings()).pluginId).toBe("");
    await core.dispose();
  });

  test("an existing profile gets codex-provider enabled and keeps its active provider", async () => {
    const { deps } = setup();
    const before = await createCore({ ...deps, bundled: [bundledPlugins()[0]!, ...bundledPlugins().slice(2)] });
    await before.saveProviderSettings(SETTINGS);
    await before.dispose();
    const after = await createCore({ ...deps, bundled: bundledPlugins() });
    expect((await after.listPlugins()).find((p) => p.id === "codex-provider")).toMatchObject({ state: "enabled" });
    expect((await after.getProviderSettings()).pluginId).toBe("openai-compatible");
    await after.dispose();
  });
});
