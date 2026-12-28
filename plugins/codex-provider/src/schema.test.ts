import { describe, expect, it } from "vitest";
import { dropNulls, toStrictSchema } from "./schema";

// Literal copy of z.toJSONSchema(cardOutputSchema); a plugin may not import core.
const cardOutputJsonSchema = {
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
                refs: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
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
};

interface StrictCards {
  properties: { cards: { items: { properties: { atoms: { items: Record<string, unknown> } } } } };
}
const optional = { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a"] };

describe("toStrictSchema", () => {
  it("requires every field and lets optional ones be null", () => {
    expect(toStrictSchema(optional)).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["a", "b"],
      properties: { a: { type: "string" }, b: { anyOf: [{ type: "string" }, { type: "null" }] } },
    });
  });

  it("makes nested objects in arrays strict and removes $schema", () => {
    const strict = toStrictSchema(cardOutputJsonSchema) as StrictCards;
    expect(strict).not.toHaveProperty("$schema");
    const atom = strict.properties.cards.items.properties.atoms.items;
    expect(atom).toMatchObject({ additionalProperties: false, required: ["type", "text", "refs", "supersedes"] });
    expect(atom.properties).toMatchObject({
      supersedes: { anyOf: [{ type: "string" }, { type: "null" }] },
      text: { type: "string", minLength: 1 },
    });
  });
});

describe("dropNulls", () => {
  it("removes only optional nulls", () => {
    expect(dropNulls({ a: "x", b: null }, optional)).toEqual({ a: "x" });
    expect(dropNulls({ a: null, b: "y" }, optional)).toEqual({ a: null, b: "y" });
  });

  it("drops optional nulls inside arrays of objects", () => {
    const value = { cards: [{ title: "t", atoms: [{ type: "fact", text: "x", refs: ["1"], supersedes: null }] }] };
    const schema = {
      type: "object",
      properties: {
        cards: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              atoms: {
                type: "array",
                items: {
                  type: "object",
                  properties: { type: { type: "string" }, text: { type: "string" }, refs: { type: "array" }, supersedes: { type: "string" } },
                  required: ["type", "text", "refs"],
                },
              },
            },
            required: ["title", "atoms"],
          },
        },
      },
      required: ["cards"],
    };
    expect(dropNulls(value, schema)).toEqual({
      cards: [{ title: "t", atoms: [{ type: "fact", text: "x", refs: ["1"] }] }],
    });
  });
});
