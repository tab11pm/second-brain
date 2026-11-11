import { describe, expect, test } from "vitest";
import { createCore } from "../create-core";
import { NOW_ISO, atom, card, chunk, message, project, session, setup } from "../testing/core-fixtures";

// Two ready cards (one dated, one undated) and one pending card that must not be exported.
async function withCards() {
  const { repo, deps } = setup();
  const core = await createCore(deps);
  await repo.write(async (tx) => {
    await tx.put("projects", project("p1", "/work/a", "src1"));
    await tx.put("sessions", { ...session("s1", "p1"), title: "Demo session" });
    await tx.put("messages", message("m1", "s1", 0, "zebrafish notes"));
    await tx.put("messages", message("m3", "s1", 1, "undated note", { eventAt: null }));
    await tx.put("chunks", chunk("c1", "s1", ["m1"]));
    await tx.put("chunks", chunk("c3", "s1", ["m3"]));
    await tx.put("cards", card("k1", "c1", "Zebrafish"));
    await tx.put("cards", { ...card("k2", "c1", "Hidden"), status: "pending" });
    await tx.put("cards", card("k3", "c3", "Undated"));
    await tx.put("atoms", atom("a1", "k1", { type: "fact", text: "Use the zebrafish tank", evidenceRefs: ["m1"] }));
  });
  return core;
}

describe("exportData", () => {
  test("markdown export includes provenance and unknown date text", async () => {
    const core = await withCards();
    const file = await core.exportData("markdown");
    expect(file).toMatchObject({ filename: "second-brain-export-20261111-100000.md", mime: "text/markdown" });
    expect(file.content).toBe(
      [
        "# Second Brain — экспорт",
        "## Zebrafish\n\nsummary\n\n- **Факт:** Use the zebrafish tank\n\nИсточник: /work/a / Demo session / 2026-11-11",
        "## Undated\n\nsummary\n\nИсточник: /work/a / Demo session / дата неизвестна",
      ].join("\n\n") + "\n",
    );
    expect(file.content).not.toContain("Hidden");
  });

  test("json export has a schema header, ready cards only, and evidence with provenance", async () => {
    const core = await withCards();
    const file = await core.exportData("json");
    expect(file).toMatchObject({ filename: "second-brain-export-20261111-100000.json", mime: "application/json" });
    const body = JSON.parse(file.content);
    expect(body).toMatchObject({
      format: "second-brain-export",
      schemaVersion: 1,
      exportedAt: NOW_ISO,
      projects: [{ id: "p1", displayName: "/work/a", canonicalPath: "/work/a" }],
    });
    expect(body.cards.map((c: { id: string }) => c.id).sort()).toEqual(["k1", "k3"]);
    expect(body.cards.find((c: { id: string }) => c.id === "k1")).toEqual({
      id: "k1",
      projectId: "p1",
      title: "Zebrafish",
      summary: "summary",
      keywords: [],
      searchQuestions: [],
      eventAt: NOW_ISO,
      atoms: [
        {
          type: "fact",
          text: "Use the zebrafish tank",
          evidenceRefs: [{ messageId: "m1", sessionExternalId: "ext-s1", eventAt: NOW_ISO }],
        },
      ],
    });
  });
});
