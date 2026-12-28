import { SbError } from "@second-brain/plugin-sdk";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { cardOutputSchema, parseCardOutput } from "./output";

const ids = new Set(["m1", "m2"]);

const card = (atoms: unknown[]) => ({
  title: "Тема",
  summary: "Сводка",
  keywords: ["k"],
  searchQuestions: ["q"],
  atoms,
});
const atom = (extra: Record<string, unknown> = {}) => ({ type: "fact", text: "Факт", refs: ["m:m1"], ...extra });

function errorOf(raw: unknown): SbError {
  try {
    parseCardOutput(raw, ids);
  } catch (e) {
    return e as SbError;
  }
  throw new Error("expected a rejection");
}

describe("schema sent to providers", () => {
  it("is the generated card schema, unchanged", () => {
    expect(z.toJSONSchema(cardOutputSchema)).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        cards: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string", minLength: 1 },
              summary: { type: "string", minLength: 1 },
              keywords: { type: "array", items: { type: "string" } },
              searchQuestions: { type: "array", items: { type: "string" } },
              atoms: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: { type: "string", enum: ["fact", "decision", "problem", "solution", "constraint"] },
                    text: { type: "string", minLength: 1 },
                    refs: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
                    supersedes: { type: "string" },
                  },
                  required: ["type", "text", "refs"],
                  additionalProperties: false,
                },
              },
            },
            required: ["title", "summary", "keywords", "searchQuestions", "atoms"],
            additionalProperties: false,
          },
        },
      },
      required: ["cards"],
      additionalProperties: false,
    });
  });
});

describe("supersedes", () => {
  it.each([null, "", "   "])("%j counts as absent and is dropped from the result", (supersedes) => {
    const out = parseCardOutput({ cards: [card([atom({ supersedes })])] }, ids);
    expect(out.cards[0]!.atoms[0]).not.toHaveProperty("supersedes");
    expect(out.cards[0]!.atoms[0]!.text).toBe("Факт");
  });

  it("a text is kept", () => {
    const out = parseCardOutput({ cards: [card([atom({ supersedes: "Старое решение" })])] }, ids);
    expect(out.cards[0]!.atoms[0]!.supersedes).toBe("Старое решение");
  });
});

describe("invalid_output reasons", () => {
  it("a wrong field gives reason schema with paths only, never the answer's values or unknown keys", () => {
    const raw = {
      cards: [card([atom({ type: "SECRET", SECRET_KEY: "SECRET" })])],
    };
    const e = errorOf(raw);
    expect(e).toMatchObject({ code: "invalid_output", retryable: true, details: { reason: "schema", paths: ["cards.0.atoms.0.type"] } });
    expect(JSON.stringify(e)).not.toContain("SECRET");
  });

  it("lists at most five distinct paths", () => {
    const bad = Array.from({ length: 7 }, () => atom({ type: "nope" }));
    const e = errorOf({ cards: [card(bad)] });
    expect(e.details).toEqual({ reason: "schema", paths: ["cards.0.atoms.0.type", "cards.0.atoms.1.type", "cards.0.atoms.2.type", "cards.0.atoms.3.type", "cards.0.atoms.4.type"] });
  });
});
