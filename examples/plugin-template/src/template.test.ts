import { describe, expect, it } from "vitest";
import { createMemoryContext, runConnectorContract } from "@second-brain/plugin-sdk/testing";
import template from "./index";
import { FIXTURE_ROOT, fixtureFiles } from "./fixtures";

runConnectorContract(template, { root: FIXTURE_ROOT, files: fixtureFiles });

describe("json-sessions connector", () => {
  it("skips the header line and maps a message without timestamp to null eventAt", async () => {
    const connector = template.connector;
    if (!connector) throw new Error("json-sessions template has no connector");
    const locator = `${FIXTURE_ROOT}/json-1.json`;
    const { ctx } = createMemoryContext(template.manifest.id, fixtureFiles);
    const page = await connector.readChanges(ctx, { locator, cursor: null }, new AbortController().signal);
    expect(page.messages.map((m) => m.externalId)).toEqual(["j1-m1", "j1-m2", "j1-m3", "j1-m4"]);
    expect(page.messages[2]?.eventAt).toBeNull();
  });
});
