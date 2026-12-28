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

const KNOWN_KEYS = new Set(["cards", ...Object.keys(cardSchema.shape), ...Object.keys(atomSchema.shape)]);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isEmptyText = (v: unknown) => v === null || (typeof v === "string" && v.trim() === "");

// Models write null or "" for "no supersedes": that is absent. The schema sent to providers stays as it is.
function dropEmptySupersedes(raw: unknown): unknown {
  if (!isObject(raw) || !Array.isArray(raw.cards)) return raw;
  return {
    ...raw,
    cards: raw.cards.map((card) => {
      if (!isObject(card) || !Array.isArray(card.atoms)) return card;
      const atoms = card.atoms.map((atom) => {
        if (!isObject(atom) || !isEmptyText(atom.supersedes)) return atom;
        const rest = { ...atom };
        delete rest.supersedes;
        return rest;
      });
      return { ...card, atoms };
    }),
  };
}

// Only schema keys and indexes go into a path: a model-written key never reaches the error.
function safePaths(issues: readonly { path: readonly PropertyKey[] }[]): string[] {
  const paths = new Set<string>();
  for (const issue of issues) {
    const segments: string[] = [];
    for (const seg of issue.path) {
      const known = typeof seg === "number" || (typeof seg === "string" && (KNOWN_KEYS.has(seg) || /^\d+$/.test(seg)));
      if (!known) break;
      segments.push(String(seg));
    }
    if (segments.length > 0) paths.add(segments.join("."));
  }
  return [...paths].slice(0, 5);
}

// Strips the optional `m:` prefix from refs, then checks each one is a message of the chunk (AI-02).
export function parseCardOutput(raw: unknown, chunkMessageIds: ReadonlySet<string>): CardOutput {
  const parsed = cardOutputSchema.safeParse(dropEmptySupersedes(raw));
  if (!parsed.success) {
    throw new SbError({
      code: "invalid_output",
      message: "invalid_output: model output does not match the card schema",
      retryable: true,
      details: { reason: "schema", paths: safePaths(parsed.error.issues) },
    });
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
