import type { SbBridge } from "@second-brain/core-host/bridge";
import { CORE_METHODS } from "@second-brain/core-host/protocol";
import { SbError, type CoreClient, type CoreEvent } from "@second-brain/plugin-sdk";

// Every CoreClient method goes through the bridge; a failed call is rethrown with the same error code.
export function createChannelCore(core: SbBridge["core"]): CoreClient {
  const methods = Object.fromEntries(
    CORE_METHODS.map((name) => [
      name,
      async (...args: unknown[]) => {
        const result = await core.call(name, args);
        if (!result.ok) throw new SbError(result.error);
        return result.value;
      },
    ]),
  );
  return {
    ...methods,
    subscribe: (listener: (e: CoreEvent) => void) => core.onEvent(listener),
  } as unknown as CoreClient;
}
