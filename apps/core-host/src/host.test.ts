import type { Core, CoreDeps } from "@second-brain/core";
import type { CoreEvent } from "@second-brain/plugin-sdk";
import { describe, expect, test, vi } from "vitest";
import { runHost, type HostIo } from "./host";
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

const init = (keyStorage: "system" | "memory" = "memory", secret: string | null = null): MainToHost => ({
  type: "init",
  secret,
  keyStorage,
});

// Keep the tick timer out of the way unless a test needs it.
const LONG = 1_000_000;

describe("runHost", () => {
  test("waits for init before creating the core", async () => {
    const { io, sent, deliver } = fakeIo();
    const { core } = fakeCore();
    const makeCore = vi.fn(async () => core);
    runHost(io, { makeCore, tickMs: LONG });
    expect(makeCore).not.toHaveBeenCalled();

    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready" }));
    expect(makeCore).toHaveBeenCalledOnce();
    deliver({ type: "stop" });
  });

  test("sends secret to main only for system storage", async () => {
    const captured: CoreDeps["secrets"][] = [];
    const makeCore = async (secrets: CoreDeps["secrets"]) => {
      captured.push(secrets);
      secrets.set("sk-new");
      return fakeCore().core;
    };

    const system = fakeIo();
    runHost(system.io, { makeCore, tickMs: LONG });
    system.deliver(init("system", "sk-old"));
    await vi.waitFor(() => expect(system.sent).toContainEqual({ type: "ready" }));
    expect(system.sent).toContainEqual({ type: "secret", value: "sk-new" });
    expect(captured[0]?.storage).toBe("system");
    expect(captured[0]?.get()).toBe("sk-new");
    system.deliver({ type: "stop" });

    const memory = fakeIo();
    runHost(memory.io, { makeCore, tickMs: LONG });
    memory.deliver(init("memory", "sk-old"));
    await vi.waitFor(() => expect(memory.sent).toContainEqual({ type: "ready" }));
    expect(memory.sent.filter((m) => m.type === "secret")).toEqual([]);
    expect(captured[1]?.storage).toBe("memory");
    expect(captured[1]?.get()).toBe("sk-new");
    memory.deliver({ type: "stop" });
  });

  test("stop waits for the running tick and exits 0", async () => {
    let finishTick: () => void = () => {};
    const tick = vi.fn(() => new Promise<void>((resolve) => (finishTick = resolve)));
    const { core } = fakeCore({ tick });
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, tickMs: 1 });

    deliver(init());
    await vi.waitFor(() => expect(tick).toHaveBeenCalledOnce());
    deliver({ type: "stop" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(exit).not.toHaveBeenCalled();

    finishTick();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(tick).toHaveBeenCalledOnce();
    expect(sent).toContainEqual({ type: "ready" });
  });

  test("stop disposes the core before exit", async () => {
    const { core, dispose } = fakeCore();
    const { io, sent, exit, deliver } = fakeIo();
    runHost(io, { makeCore: async () => core, tickMs: LONG });
    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready" }));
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
      runHost(io, { makeCore: async () => core, tickMs: LONG });
      deliver(init());
      await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready" }));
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
    runHost(io, { makeCore: async () => core, tickMs: LONG });
    deliver(init());
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "ready" }));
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
    runHost(io, { makeCore: async () => core, tickMs: LONG });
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

  test("a port that arrives while the core is being created is served once it is ready", async () => {
    const { core } = fakeCore();
    const { io, deliver } = fakeIo();
    let finishCreate: (c: Core) => void = () => {};
    runHost(io, { makeCore: () => new Promise<Core>((resolve) => (finishCreate = resolve)), tickMs: LONG });
    deliver(init());
    const wire = fakeWire();
    deliver({ type: "port" }, wire);
    expect(wire.onMessage).not.toHaveBeenCalled();

    finishCreate(core);
    await vi.waitFor(() => expect(wire.onMessage).toHaveBeenCalledOnce());
    deliver({ type: "stop" });
  });
});
