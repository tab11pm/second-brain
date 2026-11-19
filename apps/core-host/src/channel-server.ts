import { toSerializedError, type CoreClient, type CoreEvent } from "@second-brain/plugin-sdk";
import type { z } from "zod";
import {
  CORE_METHODS,
  INVALID_REQUEST,
  type CoreMethod,
  type EventMsg,
  type Request,
  type Response,
  type Wire,
} from "./protocol";

type Schemas = Partial<Record<CoreMethod, z.ZodType<unknown[]>>>;

const isCoreMethod = (m: unknown): m is CoreMethod =>
  typeof m === "string" && (CORE_METHODS as readonly string[]).includes(m);

export function serveCore(
  wire: Wire,
  core: CoreClient,
  schemas: Schemas,
  log: (line: string) => void,
): void {
  // A reply that cannot be sent (DataCloneError, dead port) must not reject the handler:
  // an unhandled rejection would kill the core-host process.
  const reply = (method: string, res: Response) => {
    try {
      wire.send(res);
    } catch (e) {
      // Name only: the payload may carry the key.
      log(`${method} reply failed: ${e instanceof Error ? e.name : "unknown"}`);
    }
  };

  wire.onMessage(async (msg) => {
    const req = msg as Request;
    if (typeof req !== "object" || req === null || !Number.isInteger(req.id)) {
      // Without an id there is nobody to answer.
      log(`${INVALID_REQUEST}: no id`);
      return;
    }
    const schema = isCoreMethod(req.method) ? schemas[req.method] : undefined;
    const parsed = schema?.safeParse(req.args);
    if (!isCoreMethod(req.method) || !schema || !parsed?.success) {
      // The method name is logged, never the arguments: they can carry the key.
      log(`${INVALID_REQUEST}: ${String(req.method)}`);
      reply(String(req.method), {
        id: req.id,
        ok: false,
        error: { code: INVALID_REQUEST, message: "Некорректный запрос", retryable: false },
      });
      return;
    }
    try {
      const fn = core[req.method] as (...args: unknown[]) => Promise<unknown>;
      const value = await fn.apply(core, parsed.data);
      reply(req.method, { id: req.id, ok: true, value });
    } catch (e) {
      const error = toSerializedError(e);
      log(`${req.method} failed: ${error.code}`);
      reply(req.method, { id: req.id, ok: false, error });
    }
  });
}

// One core subscription fanned out to the added wires. A wire is removed when it closes
// or when its send throws; the others still get the event.
export function broadcastEvents(core: CoreClient): { add(wire: Wire): void; stop(): void } {
  const wires = new Set<Wire>();
  const off = core.subscribe((event: CoreEvent) => {
    const msg: EventMsg = { event };
    for (const w of wires) {
      try {
        w.send(msg);
      } catch {
        wires.delete(w);
      }
    }
  });
  return {
    add(wire) {
      wires.add(wire);
      wire.onClose(() => wires.delete(wire));
    },
    stop() {
      off();
      wires.clear();
    },
  };
}
