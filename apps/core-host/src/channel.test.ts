import { SbError, type CoreClient, type CoreEvent } from "@second-brain/plugin-sdk";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { createCallClient } from "./channel-client";
import { broadcastEvents, serveCore } from "./channel-server";
import { HOST_UNAVAILABLE, INVALID_REQUEST, type Wire } from "./protocol";

const portWire = (port: MessagePort): Wire => ({
  send: (msg) => port.postMessage(msg),
  onMessage: (cb) => port.on("message", cb),
  onClose: (cb) => port.on("close", cb),
});

// In-memory wire whose close is triggered by the test.
function fakeWire() {
  let closeCb = () => {};
  return {
    send: vi.fn<(msg: unknown) => void>(),
    onMessage: vi.fn(),
    onClose: (cb: () => void) => {
      closeCb = cb;
    },
    close: () => closeCb(),
  };
}

const ports: MessagePort[] = [];
function pair() {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return { server: portWire(port1), client: portWire(port2), serverPort: port1 };
}

afterEach(() => {
  for (const p of ports.splice(0)) p.close();
});

const STATUS = { state: "ready" } as unknown as Awaited<ReturnType<CoreClient["getStatus"]>>;
const SCHEMAS = {
  getStatus: z.tuple([]),
  search: z.tuple([z.object({ q: z.string() })]),
};

function stubCore(overrides: Partial<Record<string, unknown>> = {}) {
  const core = {
    getStatus: vi.fn(async () => STATUS),
    search: vi.fn(async () => ({ hits: [] })),
    subscribe: vi.fn(() => () => {}),
    ...overrides,
  };
  return core as unknown as CoreClient & { [k: string]: ReturnType<typeof vi.fn> };
}

describe("channel", () => {
  test("answers a valid call", async () => {
    const { server, client } = pair();
    const core = stubCore();
    serveCore(server, core, SCHEMAS, () => {});
    const calls = createCallClient();
    calls.attach(client);
    await expect(calls.call("getStatus", [])).resolves.toEqual({ ok: true, value: STATUS });
    expect(core.getStatus).toHaveBeenCalledOnce();
  });

  test("serializes core errors", async () => {
    const { server, client } = pair();
    const core = stubCore({
      getStatus: async () => {
        throw new SbError({ code: "x.y", message: "m", retryable: false });
      },
      search: async () => {
        throw new Error("secret detail");
      },
    });
    serveCore(server, core, SCHEMAS, () => {});
    const calls = createCallClient();
    calls.attach(client);
    const typed = await calls.call("getStatus", []);
    expect(typed).toMatchObject({ ok: false, error: { code: "x.y" } });
    const plain = await calls.call("search", [{ q: "a" }]);
    expect(plain).toMatchObject({ ok: false, error: { code: "internal" } });
    expect(JSON.stringify(plain)).not.toContain("secret detail");
  });

  test("rejects unknown method and bad args", async () => {
    const { server, client } = pair();
    const core = stubCore();
    serveCore(server, core, SCHEMAS, () => {});
    const replies: unknown[] = [];
    client.onMessage((m) => replies.push(m));
    const raw = [
      { id: 1, method: "constructor", args: [] },
      { id: 2, method: "__proto__", args: [] },
      { id: 3, method: "deleteEverything", args: [] },
      { id: 4, method: "search", args: [{ q: 1 }] },
      { id: 5, method: "search", args: "nope" },
      { id: 6, method: "listSources", args: [] },
    ];
    for (const r of raw) client.send(r);
    await vi.waitFor(() => expect(replies).toHaveLength(raw.length));
    for (const r of replies) {
      expect(r).toMatchObject({ ok: false, error: { code: INVALID_REQUEST } });
    }
    expect(core.search).not.toHaveBeenCalled();
    expect(core.getStatus).not.toHaveBeenCalled();
  });

  test("does not log arguments", async () => {
    const { server, client } = pair();
    const core = stubCore();
    const log: string[] = [];
    serveCore(server, core, SCHEMAS, (line) => log.push(line));
    const calls = createCallClient();
    calls.attach(client);
    await calls.call("search", [{ q: "sk-secret-123" }]);
    await calls.call("search", ["sk-secret-123"]);
    await calls.call("search", [{ q: 1, token: "sk-secret-123" }]);
    expect(log.length).toBeGreaterThan(0);
    for (const line of log) expect(line).not.toContain("sk-secret-123");
  });

  test("queues calls until a wire is attached", async () => {
    const { server, client } = pair();
    serveCore(server, stubCore(), SCHEMAS, () => {});
    const calls = createCallClient();
    const pending = calls.call("getStatus", []);
    calls.attach(client);
    await expect(pending).resolves.toEqual({ ok: true, value: STATUS });
  });

  test("fails pending calls when the wire closes", async () => {
    const { client, serverPort } = pair();
    const calls = createCallClient();
    calls.attach(client);
    const pending = calls.call("getStatus", []);
    serverPort.close();
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: HOST_UNAVAILABLE } });
    await expect(calls.call("getStatus", [])).resolves.toMatchObject({
      ok: false,
      error: { code: HOST_UNAVAILABLE },
    });
  });

  test("on failAll fails every waiting call", async () => {
    const { client } = pair();
    const calls = createCallClient();
    calls.attach(client);
    const pending = calls.call("getStatus", []);
    calls.failAll();
    await expect(pending).resolves.toMatchObject({ ok: false, error: { code: HOST_UNAVAILABLE } });
  });

  test("broadcasts events to every wire and forgets closed ones", () => {
    let emit: (e: CoreEvent) => void = () => {};
    const core = stubCore({ subscribe: vi.fn((cb: (e: CoreEvent) => void) => ((emit = cb), () => {})) });
    const bc = broadcastEvents(core);
    const a = fakeWire();
    const b = fakeWire();
    bc.add(a);
    bc.add(b);

    a.close(); // closes before any event
    const first: CoreEvent = { type: "record.changed", recordId: "r1" };
    emit(first);
    expect(a.send).not.toHaveBeenCalled();
    expect(b.send).toHaveBeenCalledWith({ event: first });

    bc.stop();
    emit({ type: "job.changed", jobId: "j1" });
    expect(b.send).toHaveBeenCalledOnce();
  });

  test("a wire whose send throws does not stop delivery to the others", () => {
    let emit: (e: CoreEvent) => void = () => {};
    const core = stubCore({ subscribe: vi.fn((cb: (e: CoreEvent) => void) => ((emit = cb), () => {})) });
    const bc = broadcastEvents(core);
    const bad = fakeWire();
    const good = fakeWire();
    bad.send.mockImplementation(() => {
      throw new Error("dead port");
    });
    bc.add(bad);
    bc.add(good);

    const first: CoreEvent = { type: "record.changed", recordId: "r1" };
    emit(first);
    expect(good.send).toHaveBeenCalledWith({ event: first });

    emit({ type: "job.changed", jobId: "j1" });
    expect(bad.send).toHaveBeenCalledOnce(); // dropped after the throw
    expect(good.send).toHaveBeenCalledTimes(2);
  });

  test("a reply that cannot be sent is logged, not thrown", async () => {
    const { server, client } = pair();
    const failing: Wire = {
      ...server,
      send: () => {
        throw Object.assign(new Error("could not clone"), { name: "DataCloneError" });
      },
    };
    const log: string[] = [];
    serveCore(failing, stubCore(), SCHEMAS, (line) => log.push(line));
    client.send({ id: 1, method: "getStatus", args: [] });
    await vi.waitFor(() => expect(log).toContain("getStatus reply failed: DataCloneError"));
  });
});
