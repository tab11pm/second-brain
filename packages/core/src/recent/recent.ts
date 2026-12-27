import { SbError, type AtomType, type RecentCardDto, type RecentPage, type RecentQuery, type ReplacementDto } from "@second-brain/plugin-sdk";
import type { ReadTx } from "../repository";
import type { AtomRow, ChunkRow, MessageRow } from "../rows";
import { cardEventAt, isCardSuperseded, replacedAtomIds } from "../search/search";

export const ATOM_TYPES: readonly AtomType[] = ["fact", "decision", "problem", "solution", "constraint"];
export const REPLACEMENTS_LIMIT = 20;

export interface RecentParams {
  since: string | null;
  types: AtomType[] | null;
  limit: number;
  after: { eventAt: string | null; id: string } | null;
}

// Same clamping as search: a limit outside 1..50 is brought into range, never rejected here.
export function parseRecentQuery(q: RecentQuery): RecentParams {
  const requested = q.limit ?? 20;
  const limit = Number.isFinite(requested) ? Math.min(50, Math.max(1, Math.floor(requested))) : 20;
  return {
    since: q.since ?? null,
    types: q.types?.length ? [...new Set(q.types)] : null,
    limit,
    after: q.cursor ? decodeRecentCursor(q.cursor) : null,
  };
}

// Cursor = the last card of the previous page: "<eventAt or empty>|<id>". The id is URI-encoded, so "|" cannot occur in it.
export function encodeRecentCursor(eventAt: string | null, id: string): string {
  return `${eventAt ?? ""}|${encodeURIComponent(id)}`;
}

function decodeRecentCursor(cursor: string): { eventAt: string | null; id: string } {
  const bar = cursor.indexOf("|");
  const invalid = () => new SbError({ code: "invalid_cursor", message: "Неверный курсор", retryable: false });
  if (bar < 0) throw invalid();
  const eventAt = cursor.slice(0, bar) || null;
  if (eventAt !== null && Number.isNaN(Date.parse(eventAt))) throw invalid();
  let id: string;
  try {
    id = decodeURIComponent(cursor.slice(bar + 1));
  } catch {
    throw invalid();
  }
  if (id === "") throw invalid();
  return { eventAt, id };
}

// Newest first by eventAt (ISO UTC strings sort lexically); a null eventAt sorts last; ties by id ascending.
export function compareRecent(a: { eventAt: string | null; id: string }, b: { eventAt: string | null; id: string }): number {
  if (a.eventAt !== b.eventAt) {
    if (a.eventAt === null) return 1;
    if (b.eventAt === null) return -1;
    return a.eventAt < b.eventAt ? 1 : -1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

interface RecentCard {
  id: string;
  title: string;
  projectId: string;
  sourceId: string;
  eventAt: string | null;
  superseded: boolean;
  atoms: AtomRow[];
}

// The cards the listing shows: ready cards whose session still exists, with the same eventAt and superseded rules as search.
export async function listRecentCardsFrom(tx: ReadTx, q: RecentQuery): Promise<RecentPage> {
  const p = parseRecentQuery(q);
  const atoms = await tx.all("atoms");
  const replaced = replacedAtomIds(atoms);
  const atomsByCard = new Map<string, AtomRow[]>();
  for (const atom of atoms) {
    const list = atomsByCard.get(atom.cardId);
    if (list) list.push(atom);
    else atomsByCard.set(atom.cardId, [atom]);
  }

  const cards: RecentCard[] = [];
  for (const card of await tx.all("cards", { status: "ready" })) {
    const session = await tx.get("sessions", card.sessionId);
    if (!session) continue;
    const chunk = await tx.get("chunks", card.chunkId);
    const eventAt = cardEventAt(chunk?.refs ?? [], await messagesOf(tx, chunk));
    if (p.since !== null && (eventAt === null || eventAt < p.since)) continue;
    const cardAtoms = atomsByCard.get(card.id) ?? [];
    cards.push({
      id: card.id,
      title: card.title,
      projectId: card.projectId,
      sourceId: session.sourceId,
      eventAt,
      superseded: isCardSuperseded(cardAtoms, replaced),
      atoms: cardAtoms,
    });
  }

  const counts = Object.fromEntries(ATOM_TYPES.map((type) => [type, 0])) as Record<AtomType, number>;
  for (const card of cards) for (const atom of card.atoms) counts[atom.type] += 1;

  const types = p.types ? new Set(p.types) : null;
  const matching = cards.filter((card) => !types || card.atoms.some((atom) => types.has(atom.type)));
  matching.sort(compareRecent);
  const rest = p.after ? matching.filter((card) => compareRecent(card, p.after!) > 0) : matching;
  const pageCards = rest.slice(0, p.limit);
  const hasMore = rest.length > p.limit;
  const last = pageCards[pageCards.length - 1];
  return {
    items: pageCards.map((card) => toRecentDto(card, types)),
    total: matching.length,
    counts,
    cursor: hasMore && last ? encodeRecentCursor(last.eventAt, last.id) : null,
    hasMore,
  };
}

async function messagesOf(tx: ReadTx, chunk: ChunkRow | undefined): Promise<Map<string, MessageRow>> {
  const out = new Map<string, MessageRow>();
  for (const ref of chunk?.refs ?? []) {
    const message = await tx.get("messages", ref.messageId);
    if (message) out.set(message.id, message);
  }
  return out;
}

function toRecentDto(card: RecentCard, types: Set<AtomType> | null): RecentCardDto {
  const atoms = card.atoms
    .filter((atom) => !types || types.has(atom.type))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((atom) => ({ id: atom.id, type: atom.type, text: atom.text }));
  return {
    id: card.id,
    title: card.title,
    projectId: card.projectId,
    sourceId: card.sourceId,
    eventAt: card.eventAt,
    superseded: card.superseded,
    atoms,
  };
}

// Suggested replacements only; the target of each must still exist. Newest first, at most REPLACEMENTS_LIMIT.
export async function listReplacementsFrom(tx: ReadTx): Promise<ReplacementDto[]> {
  const rows: { eventAt: string | null; dto: ReplacementDto }[] = [];
  for (const atom of await tx.all("atoms", { confirmationStatus: "suggested" })) {
    if (atom.supersedesAtomId === null) continue;
    const before = await tx.get("atoms", atom.supersedesAtomId);
    if (!before) continue;
    const card = await tx.get("cards", atom.cardId);
    if (!card) continue;
    const afterAt = await eventAtOfCard(tx, card.chunkId);
    const beforeAt = await eventAtOfCard(tx, (await tx.get("cards", before.cardId))?.chunkId);
    rows.push({
      eventAt: afterAt,
      dto: {
        atomId: atom.id,
        cardId: atom.cardId,
        projectId: card.projectId,
        before: { text: before.text, eventAt: beforeAt },
        after: { text: atom.text, eventAt: afterAt },
      },
    });
  }
  rows.sort((a, b) => compareRecent({ eventAt: a.eventAt, id: a.dto.atomId }, { eventAt: b.eventAt, id: b.dto.atomId }));
  return rows.slice(0, REPLACEMENTS_LIMIT).map((row) => row.dto);
}

async function eventAtOfCard(tx: ReadTx, chunkId: string | undefined): Promise<string | null> {
  if (chunkId === undefined) return null;
  const chunk = await tx.get("chunks", chunkId);
  return cardEventAt(chunk?.refs ?? [], await messagesOf(tx, chunk));
}
