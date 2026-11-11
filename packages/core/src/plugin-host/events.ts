import type { CoreEvent } from "@second-brain/plugin-sdk";

export interface EventBus {
  emit(e: CoreEvent): void;
  subscribe(l: (e: CoreEvent) => void): () => void;
}

// Listeners run in-process; a throwing listener must not break the emitter or the other listeners.
export function createEventBus(): EventBus {
  const listeners = new Set<(e: CoreEvent) => void>();
  return {
    emit(e) {
      for (const l of [...listeners]) {
        try {
          l(e);
        } catch {
          // swallowed on purpose: one broken subscriber cannot stop the host
        }
      }
    },
    subscribe(l) {
      // Wrapped so subscribing the same function twice yields two independent subscriptions.
      const wrapped = (e: CoreEvent) => l(e);
      listeners.add(wrapped);
      return () => {
        listeners.delete(wrapped);
      };
    },
  };
}
