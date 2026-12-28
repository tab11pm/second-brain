import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { createServer, type Socket } from "node:net";
import { callMcpHost, getMcpSocketPath, getRuntimeDirectory, handleInternalRequest, request, runMcpBridge, startMcpHostServer } from "./server";

const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "sb-mcp-test-"));
  dirs.push(dir);
  vi.stubEnv("XDG_RUNTIME_DIR", dir);
  return dir;
}

describe("MCP local bridge", () => {
  it("uses an owned XDG runtime directory or a private tmp fallback", () => {
    expect(getRuntimeDirectory(1000, { XDG_RUNTIME_DIR: "/run/user/1000" }, (path) => path === "/run/user/1000")).toBe("/run/user/1000");
    expect(getRuntimeDirectory(1000, {}, () => false)).toBe(join(tmpdir(), "second-brain-1000"));
    expect(getRuntimeDirectory(1000, { XDG_RUNTIME_DIR: "/unsafe" }, () => false)).toBe(join(tmpdir(), "second-brain-1000"));
  });
  it("serves read-only calls through a private per-profile Unix socket", async (context) => {
    const dir = await fixture();
    const host = await startMcpHostServer({ profileDir: join(dir, "profile"), onCall: async (name) => ({ name, items: [] }) }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "EPERM") context.skip("This sandbox denies Unix socket binds; packaged acceptance covers the round trip.");
      throw error;
    });
    try {
      expect(host.socketPath).toBe(getMcpSocketPath(join(dir, "profile")));
      expect((await stat(host.socketPath)).mode & 0o777).toBe(0o600);
      await expect(callMcpHost("get_status", {}, host.socketPath)).resolves.toEqual({ name: "get_status", items: [] });
    } finally {
      await host?.close();
    }
  });

  it("answers a host call that takes 150 ms over a real socket", async (context) => {
    const dir = await fixture();
    const host = await startMcpHostServer({
      profileDir: join(dir, "profile"),
      onCall: async (name) => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return { name };
      },
    }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "EPERM") context.skip("This sandbox denies Unix socket binds; packaged acceptance covers the round trip.");
      throw error;
    });
    try {
      await expect(callMcpHost("get_status", {}, host.socketPath)).resolves.toEqual({ name: "get_status" });
    } finally {
      await host?.close();
    }
  });

  it("returns MCP isError when the GUI host is unavailable and writes only protocol data to stdout", async () => {
    const dir = await fixture();
    const input = new PassThrough();
    const output = new PassThrough();
    let stdout = "";
    output.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    const running = runMcpBridge(input, output, join(dir, "missing.sock"));
    const frame = Buffer.from('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_status","arguments":{"ключ":"значение"}}}\n');
    const split = frame.indexOf(Buffer.from("ключ")) + 2;
    input.write(frame.subarray(0, split));
    input.write(frame.subarray(split));
    await new Promise((resolve) => setTimeout(resolve, 30));
    input.end();
    await running;
    expect(JSON.parse(stdout)).toMatchObject({ id: 2, result: { isError: true, content: [{ type: "text", text: expect.stringContaining("Second Brain не запущен") }] } });
    expect(stdout).not.toContain("MCP bridge failed");
  });

  it("rejects an early-close or partial host response instead of hanging", async () => {
    const peer = Object.assign(new EventEmitter(), {
      setEncoding: () => undefined,
      write: () => queueMicrotask(() => { peer.emit("data", '{"ok":'); peer.emit("end"); }),
      destroy: () => peer,
    });
    await expect(request(peer as unknown as Socket, { id: 1, method: "call" })).rejects.toMatchObject({ code: "core_unavailable" });
  });

  it("keeps the connection open until the answer arrives, then ends it", async () => {
    let ended = false;
    const peer = Object.assign(new EventEmitter(), {
      setEncoding: () => undefined,
      write: () => {
        setTimeout(() => peer.emit("data", '{"id":1,"ok":true,"value":null}\n'), 30);
        return true;
      },
      end: () => {
        ended = true;
        return peer;
      },
      destroy: () => peer,
    });
    const answer = request(peer as unknown as Socket, { id: 1, method: "ping" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(ended).toBe(false);
    await expect(answer).resolves.toEqual({ id: 1, ok: true, value: null });
    expect(ended).toBe(true);
  });

  it("resolves only after a slow output has taken the last reply", async () => {
    const dir = await fixture();
    const input = new PassThrough();
    let flushed = false;
    const output = new Writable({
      write(_chunk, _encoding, done) {
        setTimeout(() => {
          flushed = true;
          done();
        }, 100);
      },
    });
    const running = runMcpBridge(input, output, join(dir, "missing.sock")).then(() => flushed);
    input.end('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
    await expect(running).resolves.toBe(true);
  });

  it("refuses a second live MCP host for the same profile", async (context) => {
    const dir = await fixture();
    const host = await startMcpHostServer({ profileDir: join(dir, "profile"), onCall: async () => null }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "EPERM") context.skip("This sandbox denies Unix socket binds; packaged acceptance covers duplicate-host refusal.");
      throw error;
    });
    try {
      await expect(startMcpHostServer({ profileDir: join(dir, "profile"), onCall: async () => null })).rejects.toThrow("already running");
    } finally {
      await host.close();
    }
  });

  it("removes a stale same-user socket and validates internal tool names", async (context) => {
    const dir = await fixture();
    const profileDir = join(dir, "profile");
    const stalePath = getMcpSocketPath(profileDir);
    await mkdir(dirname(stalePath), { recursive: true, mode: 0o700 });
    const stale = createServer();
    try {
      await new Promise<void>((resolve, reject) => {
        stale.once("error", reject);
        stale.listen(stalePath, () => {
          stale.removeListener("error", reject);
          resolve();
        });
      });
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") context.skip("This sandbox denies Unix socket binds; packaged acceptance covers stale-socket cleanup.");
      throw error;
    }
    const parkedPath = `${stalePath}.parked`;
    await rename(stalePath, parkedPath);
    await new Promise<void>((resolve) => stale.close(() => resolve()));
    await rename(parkedPath, stalePath);
    const onCall = vi.fn(async () => null);
    const host = await startMcpHostServer({ profileDir, onCall });
    try {
      expect((await stat(host.socketPath)).isSocket()).toBe(true);
    } finally {
      await host.close();
    }
    const invalid = await handleInternalRequest(JSON.stringify({ id: 2, method: "call", params: { name: "delete_all", args: {} } }), onCall);
    expect(invalid).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    expect(onCall).not.toHaveBeenCalled();
  });
});
