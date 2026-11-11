import { SbError } from "@second-brain/plugin-sdk";
import { z } from "zod";
import type { AtomRow } from "../rows";

export interface CardOutput {
  cards: {
    title: string;
    summary: string;
    keywords: string[];
    searchQuestions: string[];
    atoms: { type: AtomRow["type"]; text: string; refs: string[]; supersedes?: string }[];
  }[];
}

const atomSchema = z.object({
  type: z.enum(["fact", "decision", "problem", "solution", "constraint"]),
  text: z.string().trim().min(1),
  refs: z.array(z.string().min(1)).min(1),
  supersedes: z.string().optional(),
});

const cardSchema = z.object({
  title: z.string().trim().min(1),
  summary: z.string().trim().min(1),
  keywords: z.array(z.string()),
  searchQuestions: z.array(z.string()),
  atoms: z.array(atomSchema),
});

export const cardOutputSchema: z.ZodType<CardOutput> = z.object({ cards: z.array(cardSchema) });

// Strips the optional `m:` prefix from refs, then checks each one is a message of the chunk (AI-02).
export function parseCardOutput(raw: unknown, chunkMessageIds: ReadonlySet<string>): CardOutput {
  const parsed = cardOutputSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SbError({ code: "invalid_output", message: "invalid_output: model output does not match the card schema", retryable: true });
  }
  const unknown: string[] = [];
  const cards = parsed.data.cards.map((card) => ({
    ...card,
    atoms: card.atoms.map((atom) => {
      const refs = atom.refs.map((ref) => ref.replace(/^m:/, ""));
      unknown.push(...refs.filter((ref) => !chunkMessageIds.has(ref)));
      return { ...atom, refs };
    }),
  }));
  if (unknown.length > 0) {
    throw new SbError({
      code: "invalid_references",
      message: "invalid_references: card cites messages outside its chunk",
      retryable: true,
      details: { unknown },
    });
  }
  return { cards };
}
