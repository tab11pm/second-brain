import { describe, expect, it, vi } from "vitest";
import type { SbBridge } from "@second-brain/core-host/bridge";
import { CORE_METHODS } from "@second-brain/core-host/protocol";
import { SbError } from "@second-brain/plugin-sdk";
import { createChannelCore } from "./channel-core";

const OK = { ok: true as const, value: null };

function fakeBridge(call = vi.fn<SbBridge["core"]["call"]>(async () => OK)) {
  const onEvent = vi.fn(() => () => {});
  return { core: { call, onEvent } as unknown as SbBridge["core"], call, onEvent };
}

describe("createChannelCore", () => {
  it("maps every method to bridge call", async () => {
    const { core, call } = fakeBridge();
    const client = createChannelCore(core) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    for (const method of CORE_METHODS) {
      await client[method]!("a", 1);
      expect(call).toHaveBeenLastCalledWith(method, ["a", 1]);
    }
  });

  it("throws SbError with the same code on ok:false", async () => {
    const error = { code: "core_unavailable", message: "Ядро недоступно.", retryable: false };
    const { core } = fakeBridge(vi.fn<SbBridge["core"]["call"]>(async () => ({ ok: false as const, error })));
    const failure = await createChannelCore(core).getStatus().catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(SbError);
    expect((failure as SbError).code).toBe("core_unavailable");
  });

  it("subscribe goes through onEvent", () => {
    const { core, onEvent } = fakeBridge();
    const listener = () => {};
    createChannelCore(core).subscribe(listener);
    expect(onEvent).toHaveBeenCalledWith(listener);
  });
});
