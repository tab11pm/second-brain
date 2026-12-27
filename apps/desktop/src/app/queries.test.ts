import { describe, expect, it } from "vitest";
import { createQueryClient } from "./queries";
import type { SoundPlayer } from "./sounds/player";
import type { VoiceName } from "./sounds/voices";

function recorder() {
  const voices: VoiceName[] = [];
  const sink: SoundPlayer = { play: (v) => voices.push(v) };
  return { voices, sink };
}

// Runs one mutation through a client built with `sink`; the failure of a mutation is swallowed here.
async function run(sink: SoundPlayer, options: Record<string, unknown>, result: () => Promise<unknown>) {
  const client = createQueryClient(sink);
  const mutation = client.getMutationCache().build(client, { mutationFn: result, ...options });
  await mutation.execute(undefined).catch(() => {});
  client.clear();
}

describe("mutation results", () => {
  it("a success with meta.sound sounds that voice", async () => {
    const { voices, sink } = recorder();
    await run(sink, { meta: { sound: "done" } }, async () => ({ saved: true }));
    expect(voices).toEqual(["done"]);
  });

  it("a success without meta is silent", async () => {
    const { voices, sink } = recorder();
    await run(sink, {}, async () => ({ saved: true }));
    expect(voices).toEqual([]);
  });

  it("a failure sounds error, with or without meta", async () => {
    const { voices, sink } = recorder();
    await run(sink, { meta: { sound: "done" } }, async () => {
      throw new Error("boom");
    });
    await run(sink, {}, async () => {
      throw new Error("boom");
    });
    expect(voices).toEqual(["error", "error"]);
  });

  it("a connection check that answers ok:false sounds error, ok:true sounds done", async () => {
    const { voices, sink } = recorder();
    await run(sink, { meta: { sound: "done" } }, async () => ({ ok: false, error: { code: "auth_failed" } }));
    await run(sink, { meta: { sound: "done" } }, async () => ({ ok: true }));
    expect(voices).toEqual(["error", "done"]);
  });

  it("a file dialog the user closed (canceled) is silent", async () => {
    const { voices, sink } = recorder();
    await run(sink, { meta: { sound: "done" } }, async () => ({ canceled: true }));
    expect(voices).toEqual([]);
  });

  it("a voice that depends on the variables picks one per call", async () => {
    const { voices, sink } = recorder();
    const sound = (variables: unknown) => (variables === "sync" ? "start" : undefined);
    await run(sink, { meta: { sound } }, async () => ({ ok: true }));
    expect(voices).toEqual([]);
    const client = createQueryClient(sink);
    const mutation = client.getMutationCache().build(client, { mutationFn: async () => ({}), meta: { sound } });
    await mutation.execute("sync");
    expect(voices).toEqual(["start"]);
    client.clear();
  });

  it("the default client without a sink still reports the failure to the caller", async () => {
    const client = createQueryClient();
    const mutation = client.getMutationCache().build(client, {
      mutationFn: async () => {
        throw new Error("boom");
      },
    });
    await expect(mutation.execute(undefined)).rejects.toThrow("boom");
    client.clear();
  });
});
