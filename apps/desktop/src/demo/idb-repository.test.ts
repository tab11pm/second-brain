import "fake-indexeddb/auto";
import type { SourceMessage } from "@second-brain/plugin-sdk";
import {
  discoverSource,
  enqueueImports,
  importSession,
  type SourceRow,
} from "@second-brain/core";
import { createFakeConnector, fakeContext, runRepositoryContract } from "@second-brain/core/testing";
import { describe, expect, test } from "vitest";
import { createIdbRepository } from "./idb-repository";

runRepositoryContract("idb", () => createIdbRepository("test-" + crypto.randomUUID()));

const NOW = new Date("2026-11-11T10:00:00.000Z");
const FAKE_KEY = "sk-DEMO-not-a-real-key-0000";
const SOURCE: SourceRow = {
  id: "src-1",
  pluginId: "fake",
  name: "Fake",
  root: "/fake",
  parserVersion: "fake-1",
  diagnostic: null,
  lastSuccessAt: null,
};

describe("idb repository with the import service", () => {
  test("import service runs end-to-end on idb repository", async () => {
    const repo = await createIdbRepository("test-" + crypto.randomUUID());
    const messages: SourceMessage[] = Array.from({ length: 30 }, (_, i) => ({
      externalId: `m${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      order: i,
      text: i === 0 ? `my key is ${FAKE_KEY}` : `message ${i} about the zebrafish tank`,
      eventAt: null,
    }));
    const conn = createFakeConnector({
      sessions: [
        {
          externalId: "s1",
          projectPath: "/work/app",
          title: "s1",
          lastActivityAt: "2026-11-10T09:00:00.000Z",
          sizeBytes: 1,
          locator: "loc-s1",
        },
      ],
      data: { "loc-s1": { messages } },
      pageSize: 10,
    });
    const ctx = fakeContext(NOW);
    const signal = new AbortController().signal;

    await repo.write((tx) => tx.put("sources", SOURCE));
    await discoverSource(repo, SOURCE, conn, ctx, NOW);
    // Stands in for the user selecting every discovered project.
    await repo.write(async (tx) => {
      for (const p of await tx.all("projects")) await tx.put("projects", { ...p, selected: true });
    });
    await enqueueImports(repo, NOW);
    for (const job of (await repo.dump()).jobs) {
      if (job.type !== "import") continue;
      await importSession(repo, job, conn, ctx, signal, NOW);
      await repo.write((tx) => tx.put("jobs", { ...job, state: "succeeded" }));
    }

    const dump = await repo.dump();
    expect(dump.messages).toHaveLength(30);
    expect(JSON.stringify(dump)).not.toContain("sk-DEMO");
    expect(dump.jobs.some((j) => j.type === "card")).toBe(true);
  });
});
