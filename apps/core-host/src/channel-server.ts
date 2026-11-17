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
      const res: Response = {
        id: req.id,
        ok: false,
        error: { code: INVALID_REQUEST, message: "Некорректный запрос", retryable: false },
      };
      wire.send(res);
      return;
    }
    try {
      const fn = core[req.method] as (...args: unknown[]) => Promise<unknown>;
      const value = await fn.apply(core, parsed.data);
      const res: Response = { id: req.id, ok: true, value };
      wire.send(res);
    } catch (e) {
      const error = toSerializedError(e);
      log(`${req.method} failed: ${error.code}`);
      const res: Response = { id: req.id, ok: false, error };
      wire.send(res);
    }
  });
}

// One core subscription, fanned out to every wire in the set. A wire leaves the set
// when it closes; the hook is attached on first delivery, so a wire that closes before
// any event stays in the set until the next one.
export function broadcastEvents(core: CoreClient, wires: Set<Wire>): () => void {
  const hooked = new WeakSet<Wire>();
  return core.subscribe((event: CoreEvent) => {
    const msg: EventMsg = { event };
    for (const w of wires) {
      if (!hooked.has(w)) {
        hooked.add(w);
        w.onClose(() => wires.delete(w));
      }
      w.send(msg);
    }
  });
}
