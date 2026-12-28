import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { codexError } from "./events";

const MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const STDERR_TAIL_CHARS = 4096;
const KILL_AFTER_MS = 2000;
const isWindows = process.platform === "win32";

export interface RunOptions {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin?: string;
  signal: AbortSignal;
  timeoutMs: number;
  onLine?: (line: string) => void;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderrTail: string;
}

// One child in its own process group. Abort, timeout, oversize stdout or a throw from onLine kill the
// whole group and the promise settles only after it has exited.
export function runCodex(o: RunOptions): Promise<RunResult> {
  return new Promise<RunResult>((resolve, reject) => {
    const child = spawn(o.file, o.args, {
      cwd: o.cwd,
      env: o.env,
      shell: false,
      detached: !isWindows,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let finished = false;
    let failure: { error: unknown } | null = null;
    let killed = false;
    let killTimer: NodeJS.Timeout | undefined;
    let stdoutBytes = 0;
    let stdout = "";
    let stderrTail = "";
    let pending = "";
    const outDecoder = new StringDecoder("utf8");
    const errDecoder = new StringDecoder("utf8");

    const sendSignal = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        // The group is already gone.
      }
    };
    const kill = () => {
      if (killed) return;
      killed = true;
      if (isWindows) {
        if (child.pid !== undefined) {
          spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => {});
        }
        return;
      }
      sendSignal("SIGTERM");
      killTimer = setTimeout(() => sendSignal("SIGKILL"), KILL_AFTER_MS);
    };
    const fail = (error: unknown) => {
      if (failure) return;
      failure = { error };
      kill();
    };

    const timer = setTimeout(() => fail(codexError("timeout")), o.timeoutMs);
    const onAbort = () => fail(o.signal.reason);
    if (o.signal.aborted) onAbort();
    else o.signal.addEventListener("abort", onAbort, { once: true });

    const settle = (done: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      o.signal.removeEventListener("abort", onAbort);
      done();
    };

    const handleLine = (line: string) => {
      if (o.onLine && line.trim() !== "") o.onLine(line.replace(/\r$/, ""));
    };

    // EPIPE: the process may exit before reading stdin; its exit code decides the outcome.
    child.stdin?.on("error", () => {});
    child.stdin?.end(o.stdin ?? "");

    child.stdout?.on("data", (chunk: Buffer) => {
      if (failure) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_STDOUT_BYTES) return fail(codexError("invalid_output", { reason: "too_large" }));
      // The decoder keeps a multi-byte character that a chunk split in half.
      const text = outDecoder.write(chunk);
      stdout += text;
      pending += text;
      let nl: number;
      while (!failure && (nl = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, nl);
        pending = pending.slice(nl + 1);
        try {
          handleLine(line);
        } catch (e) {
          fail(e);
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + errDecoder.write(chunk)).slice(-STDERR_TAIL_CHARS);
    });

    child.on("error", (e: NodeJS.ErrnoException) => {
      if (child.pid !== undefined) return fail(codexError("provider_unavailable"));
      settle(() => reject(codexError(e.code === "ENOENT" ? "codex_not_found" : "provider_unavailable")));
    });

    child.on("close", async (code: number | null) => {
      if (finished) return;
      if (!failure) {
        const tail = outDecoder.end();
        stdout += tail;
        pending += tail;
        try {
          if (pending.trim() !== "") handleLine(pending);
        } catch (e) {
          failure = { error: e };
        }
      }
      if (killed && !isWindows) await waitGroupGone(child.pid);
      if (killTimer) clearTimeout(killTimer);
      const f = failure as { error: unknown } | null;
      settle(() => (f ? reject(f.error) : resolve({ code, stdout, stderrTail })));
    });
  });
}

// Zombies still count as members of the group, but init reaps them, so the loop ends.
async function waitGroupGone(pid: number | undefined): Promise<void> {
  if (pid === undefined) return;
  for (;;) {
    try {
      process.kill(-pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}
