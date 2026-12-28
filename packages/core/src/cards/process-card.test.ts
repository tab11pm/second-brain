import type { LlmProviderCapability, ProviderConfig, Tariff } from "@second-brain/plugin-sdk";
import { describe, expect, test } from "vitest";
import { newJob } from "../import/schedule";
import { CHUNKING_VERSION } from "../prep/chunk";
import { createMemoryRepository } from "../memory-repository";
import type { Repository } from "../repository";
import type { CardRow, ChunkRow, MessageRow, ProjectRow, SessionRow } from "../rows";
import { createFakeProvider, fakeContext } from "../testing";
import { processCardJob, type CardDeps } from "./process-card";

const NOW = new Date("2026-11-11T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const CONFIG: ProviderConfig = {
  baseUrl: "http://fake.test",
  model: "fake-model",
  apiKey: "sk-DEMO-not-a-real-key-0000",
  timeoutMs: 1000,
  maxInputChars: 2000,
};
const TEXT_1 = "Use Postgres for storage.";
const TEXT_2 = "Agreed.";
const signal = new AbortController().signal;

const OUTPUT = {
  cards: [
    {
      title: "Storage choice",
      summary: "The team chose Postgres.",
      keywords: ["postgres"],
      searchQuestions: ["which database"],
      atoms: [
        { type: "decision", text: "Use Postgres for storage.", refs: ["m:m1"] },
        { type: "fact", text: "Team agreed.", refs: ["m2"] },
      ],
    },
  ],
};

function cardJob() {
  return newJob("card", "card:c1", { chunkId: "c1", sessionId: "s1" }, "p1", NOW_ISO);
}

function deps(repo: Repository, provider: LlmProviderCapability): CardDeps {
  return { repo, provider, ctx: fakeContext(NOW), config: CONFIG, now: () => NOW };
}

function message(id: string, text: string, role: MessageRow["role"]): MessageRow {
  return {
    id,
    sessionId: "s1",
    externalMessageId: `e-${id}`,
    revision: 1,
    current: true,
    role,
    order: id === "m1" ? 1 : 2,
    maskedText: text,
    hash: `hash-${id}`,
    eventAt: null,
    importedAt: NOW_ISO,
  };
}

// A card from another chunk of the same project, holding one decision atom.
function otherCard(): CardRow {
  return {
    id: "k-old",
    projectId: "p1",
    sessionId: "s1",
    chunkId: "c0",
    title: "Old",
    summary: "Old summary.",
    keywords: [],
    searchQuestions: [],
    revision: 1,
    status: "ready",
    schemaVersion: 1,
    processorVersion: "1.0.0",
    promptVersion: "card-v1",
    modelId: "fake-model",
    inputHash: "h0",
    createdAt: NOW_ISO,
  };
}

async function seed(repo: Repository, tariff: Tariff | null = null): Promise<void> {
  const project: ProjectRow = {
    id: "p1",
    displayName: "App",
    canonicalPath: null,
    mappings: [],
    selected: true,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: false,
    createdAt: NOW_ISO,
  };
  const session: SessionRow = {
    id: "s1",
    sourceId: "src-1",
    projectId: "p1",
    externalId: "ext-1",
    locator: "loc-1",
    title: null,
    cursor: null,
    lastActivityAt: null,
    missingAt: null,
    issue: null,
    processedThroughOrder: 2,
    sizeBytes: 1,
  };
  const chunk: ChunkRow = {
    id: "c1",
    sessionId: "s1",
    refs: [
      { messageId: "m1", start: 0, end: TEXT_1.length },
      { messageId: "m2", start: 0, end: TEXT_2.length },
    ],
    inputHash: "h1",
    chunkingVersion: CHUNKING_VERSION,
    generation: 1,
  };
  await repo.write(async (tx) => {
    await tx.put("projects", project);
    await tx.put("sessions", session);
    await tx.put("messages", message("m1", TEXT_1, "user"));
    await tx.put("messages", message("m2", TEXT_2, "assistant"));
    await tx.put("chunks", chunk);
    if (tariff) await tx.put("settings", { id: "provider", value: { tariff } });
  });
}

describe("processCardJob", () => {
  test("valid output publishes card, atoms and usage with versions", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const job = cardJob();
    const provider = createFakeProvider({ output: OUTPUT, usage: { inputTokens: 100, outputTokens: 20 } });

    await processCardJob(deps(repo, provider), job, signal);

    const d = await repo.dump();
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0]).toMatchObject({
      chunkId: "c1",
      sessionId: "s1",
      projectId: "p1",
      title: "Storage choice",
      revision: 1,
      status: "ready",
      schemaVersion: 1,
      processorVersion: "1.0.0",
      promptVersion: "card-v1",
      modelId: "fake-model",
      inputHash: "h1",
      createdAt: NOW_ISO,
    });
    expect(d.atoms.map((a) => [a.type, a.evidenceRefs, a.supersedesAtomId, a.confirmationStatus])).toEqual([
      ["decision", ["m1"], null, null],
      ["fact", ["m2"], null, null],
    ]);
    expect(d.usage).toEqual([
      expect.objectContaining({ jobId: job.id, providerId: "fake", model: "fake-model", inputTokens: 100, outputTokens: 20, at: NOW_ISO }),
    ]);
  });

  test("usage cost is null without tariff", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const provider = createFakeProvider({ output: OUTPUT, usage: { inputTokens: 1_000_000, outputTokens: 500_000 } });

    await processCardJob(deps(repo, provider), cardJob(), signal);

    const [usage] = (await repo.dump()).usage;
    expect(usage).toMatchObject({ cost: null, priceSource: null });
  });

  test("usage cost comes from the tariff", async () => {
    const repo = createMemoryRepository();
    await seed(repo, { inputPer1M: 1, outputPer1M: 2, currency: "USD" });
    const provider = createFakeProvider({ output: OUTPUT, usage: { inputTokens: 1_000_000, outputTokens: 500_000 } });

    await processCardJob(deps(repo, provider), cardJob(), signal);

    const [usage] = (await repo.dump()).usage;
    expect(usage).toMatchObject({ cost: { amount: 2, currency: "USD" }, priceSource: "tariff" });
  });

  test("unknown reference rejects result and keeps previous card", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    await processCardJob(deps(repo, createFakeProvider({ output: OUTPUT })), cardJob(), signal);
    const before = await repo.dump();
    const bad = { cards: [{ ...OUTPUT.cards[0]!, atoms: [{ type: "fact", text: "x", refs: ["m:zzz"] }] }] };

    await expect(processCardJob(deps(repo, createFakeProvider({ output: bad })), cardJob(), signal)).rejects.toMatchObject({
      code: "invalid_references",
      retryable: true,
      details: { unknown: ["zzz"] },
    });
    expect(await repo.dump()).toEqual(before);
  });

  test("invalid JSON output is retryable invalid_output", async () => {
    const repo = createMemoryRepository();
    await seed(repo);

    await expect(
      processCardJob(deps(repo, createFakeProvider({ output: "{not json" })), cardJob(), signal),
    ).rejects.toMatchObject({ code: "invalid_output", retryable: true });
    expect((await repo.dump()).cards).toHaveLength(0);
  });

  test("re-processing the chunk replaces its cards with a new revision", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    await processCardJob(deps(repo, createFakeProvider({ output: OUTPUT })), cardJob(), signal);
    const first = (await repo.dump()).cards[0]!;

    await processCardJob(deps(repo, createFakeProvider({ output: OUTPUT })), cardJob(), signal);

    const d = await repo.dump();
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0]).toMatchObject({ revision: 2 });
    expect(d.cards[0]!.id).not.toBe(first.id);
    expect(d.atoms).toHaveLength(2);
  });

  test("deleted session result is dropped", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const provider: LlmProviderCapability = {
      async testConnection() {},
      async generate() {
        await repo.write((tx) => tx.delete("sessions", "s1"));
        return { output: OUTPUT, usage: null };
      },
    };

    await processCardJob(deps(repo, provider), cardJob(), signal);

    expect((await repo.dump()).cards).toHaveLength(0);
  });

  test("result for a chunk regenerated during the call is dropped", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const provider: LlmProviderCapability = {
      async testConnection() {},
      async generate() {
        await repo.write(async (tx) => {
          const chunk = await tx.get("chunks", "c1");
          if (chunk) await tx.put("chunks", { ...chunk, generation: 2 });
        });
        return { output: OUTPUT, usage: null };
      },
    };

    await processCardJob(deps(repo, provider), cardJob(), signal);

    expect((await repo.dump()).cards).toHaveLength(0);
  });

  test("chunk with a non-current message is skipped without calling the provider", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    await repo.write(async (tx) => {
      const m = await tx.get("messages", "m2");
      if (m) await tx.put("messages", { ...m, current: false });
    });
    const provider = createFakeProvider({ output: OUTPUT });

    await processCardJob(deps(repo, provider), cardJob(), signal);

    expect(provider.calls).toBe(0);
    expect((await repo.dump()).cards).toHaveLength(0);
  });

  test("superseding atom is linked as suggested", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    await repo.write(async (tx) => {
      await tx.put("cards", otherCard());
      await tx.put("atoms", {
        id: "a-old",
        cardId: "k-old",
        type: "decision",
        text: "Use MySQL.",
        evidenceRefs: [],
        supersedesAtomId: null,
        confirmationStatus: null,
      });
    });
    const output = {
      cards: [
        {
          ...OUTPUT.cards[0]!,
          atoms: [{ type: "decision", text: "Use Postgres for storage.", refs: ["m1"], supersedes: "  use   MYSQL. " }],
        },
      ],
    };

    await processCardJob(deps(repo, createFakeProvider({ output })), cardJob(), signal);

    const d = await repo.dump();
    const newAtom = d.atoms.find((a) => a.text === "Use Postgres for storage.");
    expect(newAtom).toMatchObject({ supersedesAtomId: "a-old", confirmationStatus: "suggested" });
    expect(d.atoms.find((a) => a.id === "a-old")).toMatchObject({ supersedesAtomId: null, confirmationStatus: null });
    expect(d.cards.map((c) => c.id)).toContain("k-old");
  });

  test("rejected output still records usage", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    await processCardJob(deps(repo, createFakeProvider({ output: OUTPUT })), cardJob(), signal);
    const before = await repo.dump();
    const bad = { cards: [{ ...OUTPUT.cards[0]!, atoms: [{ type: "fact", text: "x", refs: ["m:zzz"] }] }] };

    await expect(
      processCardJob(deps(repo, createFakeProvider({ output: bad, usage: { inputTokens: 10, outputTokens: 5 } })), cardJob(), signal),
    ).rejects.toMatchObject({ code: "invalid_references" });

    const after = await repo.dump();
    expect(after.cards).toEqual(before.cards);
    expect(after.atoms).toEqual(before.atoms);
    expect(after.usage).toEqual([expect.objectContaining({ inputTokens: 10, outputTokens: 5 })]);
  });

  test("aborted after response records usage, publishes nothing", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const controller = new AbortController();
    const provider: LlmProviderCapability = {
      async testConnection() {},
      async generate() {
        controller.abort();
        return { output: OUTPUT, usage: { inputTokens: 7, outputTokens: 3 } };
      },
    };

    await processCardJob(deps(repo, provider), cardJob(), controller.signal);

    const d = await repo.dump();
    expect(d.cards).toHaveLength(0);
    expect(d.usage).toEqual([expect.objectContaining({ inputTokens: 7, outputTokens: 3 })]);
  });

  test("dropped result still records usage", async () => {
    const repo = createMemoryRepository();
    await seed(repo);
    const provider: LlmProviderCapability = {
      async testConnection() {},
      async generate() {
        await repo.write((tx) => tx.delete("sessions", "s1"));
        return { output: OUTPUT, usage: { inputTokens: 4, outputTokens: 2 } };
      },
    };

    await processCardJob(deps(repo, provider), cardJob(), signal);

    const d = await repo.dump();
    expect(d.cards).toHaveLength(0);
    expect(d.usage).toEqual([expect.objectContaining({ inputTokens: 4, outputTokens: 2 })]);
  });
});

test("other cards' atoms are read only when the answer supersedes an atom", async () => {
  const repo = createMemoryRepository();
  await seed(repo);
  await repo.write(async (tx) => {
    for (let i = 0; i < 200; i += 1) {
      await tx.put("cards", { ...otherCard(), id: `k${i}` });
      await tx.put("atoms", { id: `a${i}`, cardId: `k${i}`, type: "fact", text: `Old ${i}`, evidenceRefs: [], supersedesAtomId: null, confirmationStatus: null });
    }
  });
  let atomReads = 0;
  const counted: Repository = {
    ...repo,
    read: (fn) => repo.read((tx) => fn({ get: tx.get, count: tx.count, all: (store, where) => { if (store === "atoms") atomReads += 1; return tx.all(store, where); } })),
  };
  await processCardJob(deps(counted, createFakeProvider({ output: OUTPUT })), cardJob(), signal);
  expect(atomReads).toBe(0);
  expect(await repo.read((tx) => tx.all("cards", { chunkId: "c1" }))).toHaveLength(1);
});
