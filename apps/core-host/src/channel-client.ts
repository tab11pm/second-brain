// Runs in the sandboxed preload: no node:* imports.
import type { CoreEvent, SerializedError } from "@second-brain/plugin-sdk";
import {
  HOST_UNAVAILABLE,
  INVALID_REQUEST,
  type CallResult,
  type CoreMethod,
  type Request,
  type Response,
  type Wire,
} from "./protocol";

export function createCallClient() {
  let wire: Wire | null = null;
  // Set by failAll: calls fail at once instead of waiting for a port that is gone.
  let down = false;
  let nextId = 1;
  const pending = new Map<number, (r: CallResult) => void>();
  const unsent: Request[] = [];
  const listeners = new Set<(e: CoreEvent) => void>();

  const settle = (id: number, r: CallResult) => {
    pending.get(id)?.(r);
    pending.delete(id);
  };

  const send = (req: Request) => {
    try {
      wire?.send(req);
    } catch {
      // Non-cloneable arguments: fail this call only.
      settle(req.id, { ok: false, error: { code: INVALID_REQUEST, message: "Некорректный запрос", retryable: false } });
    }
  };

  const failAll = () => {
    down = true;
    unsent.length = 0;
    for (const id of [...pending.keys()]) {
      settle(id, { ok: false, error: { code: HOST_UNAVAILABLE, message: "Ядро недоступно", retryable: true } });
    }
  };

  return {
    attach(w: Wire): void {
      wire = w;
      down = false;
      w.onMessage((msg) => {
        if (wire !== w) return;
        const m = msg as Partial<Response> & { event?: CoreEvent; value?: unknown; error?: SerializedError };
        if (m.event) {
          for (const cb of listeners) cb(m.event);
          return;
        }
        if (typeof m.id !== "number") return;
        const r: CallResult = m.ok ? { ok: true, value: m.value } : { ok: false, error: m.error as SerializedError };
        settle(m.id, r);
      });
      // A replaced wire closing must not fail calls made on the new one.
      w.onClose(() => {
        if (wire === w) {
          wire = null;
          failAll();
        }
      });
      for (const req of unsent.splice(0)) send(req);
    },

    call(method: CoreMethod, args: unknown[]): Promise<CallResult> {
      return new Promise<CallResult>((resolve) => {
        const id = nextId++;
        pending.set(id, resolve);
        if (down) {
          settle(id, { ok: false, error: { code: HOST_UNAVAILABLE, message: "Ядро недоступно", retryable: true } });
          return;
        }
        const req: Request = { id, method, args };
        if (wire) send(req);
        else unsent.push(req);
      });
    },

    onEvent(cb: (e: CoreEvent) => void): () => void {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },

    failAll,
  };
}
