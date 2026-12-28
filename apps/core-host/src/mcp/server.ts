import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import { lstatSync } from "node:fs";
import { createServer, connect, type Socket } from "node:net";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { MCP_TOOLS, type McpToolName } from "@second-brain/core/mcp/names";

const MAX_FRAME = 1024 * 1024;
const SOCKET_NAME = "host.sock";
const CORE_UNAVAILABLE = "Second Brain не запущен. Откройте приложение и повторите запрос.";

export function getMcpSocketPath(profileDir = "", env: NodeJS.ProcessEnv = process.env): string {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const profile = createHash("sha256").update(profileDir).digest("hex").slice(0, 16);
  if (process.platform === "win32") return `\\\\.\\pipe\\second-brain-${uid}-${profile || "default"}`;
  const runtime = getRuntimeDirectory(uid, env);
  const base = join(runtime, "second-brain");
  return join(base, profile ? `profile-${profile}` : "default", SOCKET_NAME);
}

export function getRuntimeDirectory(
  uid: number,
  env: NodeJS.ProcessEnv,
  isOwnedDirectory: (path: string) => boolean = (path) => {
    try {
      const stat = lstatSync(path);
      return stat.isDirectory() && !stat.isSymbolicLink() && (typeof process.getuid !== "function" || stat.uid === uid);
    } catch { return false; }
  },
): string {
  if (env.XDG_RUNTIME_DIR && isOwnedDirectory(env.XDG_RUNTIME_DIR)) return env.XDG_RUNTIME_DIR;
  const runUser = uid > 0 ? `/run/user/${uid}` : "";
  if (runUser && isOwnedDirectory(runUser)) return runUser;
  return join(tmpdir(), `second-brain-${uid}`);
}

export async function startMcpHostServer(options: {
  profileDir?: string;
  onCall(name: McpToolName, args: Record<string, unknown>): Promise<unknown>;
}): Promise<{ socketPath: string; close(): Promise<void> }> {
  const socketPath = getMcpSocketPath(options.profileDir);
  const isPipe = process.platform === "win32";
  if (!isPipe) {
    const directory = dirname(socketPath);
    await secureDirectory(dirname(directory));
    await secureDirectory(directory);
    await removeStaleSocket(socketPath);
  } else {
    await refuseLivePipe(socketPath);
  }

  const server = createServer((socket) => handleSocket(socket, options.onCall));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  if (!isPipe) await chmod(socketPath, 0o600);
  const socketStat = isPipe ? null : await lstat(socketPath);
  return {
    socketPath,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => {
        void (async () => {
          try {
            if (!isPipe && socketStat) {
              const current = await lstat(socketPath);
              if (current.dev === socketStat.dev && current.ino === socketStat.ino) await unlink(socketPath);
            }
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
          }
          if (error) reject(error);
          else resolve();
        })().catch(reject);
      });
    }),
  };
}

async function refuseLivePipe(pipePath: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = connect(pipePath);
    probe.once("connect", () => { probe.destroy(); reject(new Error("Second Brain MCP host already running")); });
    probe.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
}

async function secureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true, mode: 0o700 });
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
    throw new Error("Unsafe MCP socket directory");
  }
  await chmod(path, 0o700);
}

async function removeStaleSocket(socketPath: string): Promise<void> {
  let stat;
  try { stat = await lstat(socketPath); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (!stat.isSocket() || (typeof process.getuid === "function" && stat.uid !== process.getuid())) throw new Error("Unsafe MCP socket");
  await new Promise<void>((resolve, reject) => {
    const probe = connect(socketPath);
    probe.once("connect", () => { probe.destroy(); reject(new Error("Second Brain MCP host already running")); });
    probe.once("error", async (error: NodeJS.ErrnoException) => {
      if (error.code !== "ECONNREFUSED" && error.code !== "ENOENT") return reject(error);
      try {
        const current = await lstat(socketPath);
        if (current.dev === stat.dev && current.ino === stat.ino) await unlink(socketPath);
        resolve();
      } catch (cleanupError) {
        if ((cleanupError as NodeJS.ErrnoException).code === "ENOENT") resolve();
        else reject(cleanupError);
      }
    });
  });
}

function handleSocket(socket: Socket, onCall: (name: McpToolName, args: Record<string, unknown>) => Promise<unknown>): void {
  let buffer = "";
  const timeout = setTimeout(() => socket.destroy(), 3000);
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > MAX_FRAME) return socket.destroy();
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline);
    socket.removeAllListeners("data");
    void handleInternalRequest(line, onCall).then((result) => {
      clearTimeout(timeout);
      socket.end(`${JSON.stringify(result)}\n`);
    }, () => { clearTimeout(timeout); socket.destroy(); });
  });
  socket.on("error", () => clearTimeout(timeout));
  socket.on("close", () => clearTimeout(timeout));
}

export async function handleInternalRequest(line: string, onCall: (name: McpToolName, args: Record<string, unknown>) => Promise<unknown>): Promise<unknown> {
  let request: unknown;
  try { request = JSON.parse(line); } catch { return { ok: false, error: { code: "invalid_request", message: "Invalid request" } }; }
  if (!isObject(request) || !Number.isSafeInteger(request.id)) {
    return { ok: false, error: { code: "invalid_request", message: "Invalid request" } };
  }
  if (request.method === "ping") return { id: request.id, ok: true, value: null };
  if (request.method !== "call" || !isObject(request.params)) return { id: request.id, ok: false, error: { code: "invalid_request", message: "Invalid request" } };
  const { name, args } = request.params;
  if (typeof name !== "string" || !MCP_TOOLS.includes(name as McpToolName) || !isObject(args)) {
    return { id: request.id, ok: false, error: { code: "invalid_request", message: "Invalid tool request" } };
  }
  try {
    return { id: request.id, ok: true, value: await onCall(name as McpToolName, args) };
  } catch (error) {
    const e = error as { code?: string; message?: string };
    return { id: request.id, ok: false, error: { code: e.code ?? "tool_failed", message: e.message ?? "Tool failed" } };
  }
}

export async function callMcpHost(name: McpToolName, args: Record<string, unknown>, socketPath = getMcpSocketPath()): Promise<unknown> {
  const socket = connect(socketPath);
  const response = await request(socket, { id: 1, method: "call", params: { name, args } });
  if (!isObject(response) || response.id !== 1 || response.ok !== true) {
    const error = isObject(response) && isObject(response.error) ? response.error : {};
    throw Object.assign(new Error(typeof error.message === "string" ? error.message : CORE_UNAVAILABLE), {
      code: typeof error.code === "string" ? error.code : "core_unavailable",
    });
  }
  return response.value;
}

export async function runMcpBridge(
  input: NodeJS.ReadableStream & { setEncoding(encoding: BufferEncoding): unknown } = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
  socketPath = getMcpSocketPath(),
): Promise<void> {
  let buffer = "";
  input.setEncoding("utf8");
  for await (const chunk of input) {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      if (Buffer.byteLength(line) > MAX_FRAME) throw new Error("MCP frame too large");
      buffer = buffer.slice(newline + 1);
      if (!line.trim()) continue;
      const reply = await handleMcpMessage(line, socketPath);
      if (reply !== null) output.write(`${JSON.stringify(reply)}\n`);
    }
    if (Buffer.byteLength(buffer) > MAX_FRAME) throw new Error("MCP frame too large");
  }
  // Pipes are written asynchronously; the caller may exit the process as soon as this resolves.
  await new Promise<void>((resolve) => output.write("", () => resolve()));
}

async function handleMcpMessage(line: string, socketPath: string): Promise<unknown | null> {
  let input: unknown;
  try { input = JSON.parse(line); } catch { return rpcError(null, -32700, "Parse error"); }
  if (!isObject(input) || input.jsonrpc !== "2.0" || typeof input.method !== "string") return rpcError(null, -32600, "Invalid Request");
  if (input.method.startsWith("notifications/")) return null;
  const id = input.id;
  if (id === undefined) return null;
  if (input.method === "initialize") {
    return { jsonrpc: "2.0", id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "second-brain", version: "0.1.0" } } };
  }
  if (input.method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (input.method === "tools/list") return {
    jsonrpc: "2.0", id, result: { tools: MCP_TOOLS.map((name) => ({ name, description: `Read-only Second Brain ${name} query`, inputSchema: toolSchema(name) })) },
  };
  if (input.method === "tools/call") {
    const params = isObject(input.params) ? input.params : {};
    const name = params.name;
    if (typeof name !== "string" || !MCP_TOOLS.includes(name as McpToolName)) return rpcError(id, -32602, "Unknown tool");
    const args = isObject(params.arguments) ? params.arguments : {};
    try {
      const result = await callMcpHost(name as McpToolName, args, socketPath);
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result } };
    } catch (error) {
      const message = (error as { message?: string }).message ?? CORE_UNAVAILABLE;
      return { jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: message }] } };
    }
  }
  return rpcError(id, -32601, "Method not found");
}

function toolSchema(name: McpToolName): Record<string, unknown> {
  const props: Record<string, unknown> = {
    search: { query: { type: "string" }, projectIds: { type: "array", items: { type: "string" } }, sourceIds: { type: "array", items: { type: "string" } }, kinds: { type: "array", items: { enum: ["card", "message"] } }, from: { type: "string" }, to: { type: "string" }, actuality: { enum: ["current", "superseded", "all"] }, preferFresh: { type: "boolean" }, cursor: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    get_record: { id: { type: "string" } },
    get_source_excerpt: { messageId: { type: "string" }, before: { type: "integer", minimum: 0, maximum: 5 }, after: { type: "integer", minimum: 0, maximum: 5 } },
    list_projects: { cursor: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 10 } },
    get_project: { id: { type: "string" } },
    get_status: {},
  }[name] as Record<string, unknown>;
  return { type: "object", properties: props, required: name === "search" ? ["query"] : name === "get_record" || name === "get_project" ? ["id"] : name === "get_source_excerpt" ? ["messageId"] : [], additionalProperties: false };
}

function rpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function request(socket: Socket, message: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.destroy();
      reject(error);
    };
    const timeout = setTimeout(() => {
      socket.destroy();
      fail(Object.assign(new Error(CORE_UNAVAILABLE), { code: "core_unavailable" }));
    }, 3000);
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      data += chunk;
      if (Buffer.byteLength(data) > MAX_FRAME) return socket.destroy(new Error("MCP frame too large"));
      const newline = data.indexOf("\n");
      if (newline < 0) return;
      clearTimeout(timeout);
      socket.end();
      settled = true;
      try { resolve(JSON.parse(data.slice(0, newline))); } catch { reject(new Error("Invalid host response")); }
    });
    socket.once("error", (error) => fail(Object.assign(new Error(CORE_UNAVAILABLE), { code: "core_unavailable", cause: error })));
    socket.once("end", () => {
      if (!settled) fail(Object.assign(new Error(CORE_UNAVAILABLE), { code: "core_unavailable" }));
    });
    socket.once("close", () => {
      if (!settled) fail(Object.assign(new Error(CORE_UNAVAILABLE), { code: "core_unavailable" }));
    });
    // Not end(): Windows closes a named pipe that was half-closed, so a slower answer would be lost.
    socket.write(`${JSON.stringify(message)}\n`);
  });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
