import type { GenerateResult, LlmProviderCapability } from "@second-brain/plugin-sdk";

export interface FakeProvider extends LlmProviderCapability {
  /** Number of generate calls, so tests can assert that a provider was not called. */
  calls: number;
}

// Returns `error` when set (thrown unchanged), otherwise `output` and `usage`.
export function createFakeProvider(
  o: { output?: unknown; usage?: GenerateResult["usage"]; error?: unknown } = {},
): FakeProvider {
  const provider: FakeProvider = {
    calls: 0,
    async testConnection() {},
    async generate() {
      provider.calls += 1;
      if (o.error !== undefined) throw o.error;
      return { output: o.output ?? { cards: [] }, usage: o.usage ?? null };
    },
  };
  return provider;
}
