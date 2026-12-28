import type { SearchHit, SearchPage, SearchQuery } from "@second-brain/plugin-sdk";
import type { ReadTx } from "../repository";
import type { AtomRow, CardRow, ChunkRow, MessageRow, SessionRow } from "../rows";
import { ageInDays, combineScore } from "./rank";
import { foldSearchText, tokenize, tokenStream } from "./tokenize";

type Kind = "card" | "message";
type Actuality = NonNullable<SearchQuery["actuality"]>;

interface Doc {
  kind: Kind;
  id: string;
  projectId: string;
  sourceId: string;
  title: string;
  text: string;
  eventAt: string | null;
  aiGenerated: boolean;
  superseded: boolean;
  counts: Map<string, number>;
}

export type SearchDocument = Omit<Doc, "counts">;

const SNIPPET_LEN = 200;
const SNIPPET_LEAD = 60;

// shortcut: индекс строится в памяти на каждый запрос — достаточно для 60 сообщений демо; в Stage 2 заменяется FTS5.
export async function searchRecords(tx: ReadTx, q: SearchQuery, now: Date): Promise<SearchPage> {
  const terms = tokenize(q.text);
  if (terms.length === 0) return { items: [], total: 0, cursor: null, hasMore: false };
  const kinds: Kind[] = q.kinds?.length ? q.kinds : ["card", "message"];
  const actuality: Actuality = q.actuality ?? "current";
  const preferFresh = q.preferFresh ?? false;

  const ranked: { doc: Doc; score: number }[] = [];
  for (const doc of await collectDocs(tx)) {
    if (!inScope(doc, q, kinds, actuality)) continue;
    const tfs = terms.map((t) => doc.counts.get(t) ?? 0);
    if (tfs.some((tf) => tf === 0)) continue;
    const fts5Rank = -tfs.reduce((a, b) => a + b, 0);
    ranked.push({ doc, score: combineScore(fts5Rank, ageInDays(doc.eventAt, now), preferFresh) });
  }
  ranked.sort(
    (a, b) =>
      b.score - a.score ||
      byEventDesc(a.doc.eventAt, b.doc.eventAt) ||
      (a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : 0),
  );

  const requested = q.limit ?? 20;
  const limit = Number.isFinite(requested) ? Math.min(50, Math.max(1, Math.floor(requested))) : 20;
  const parsed = Number(q.cursor);
  const offset = Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;

  const items = ranked.slice(offset, offset + limit).map(({ doc }) => toSearchHit(doc, terms));
  const end = offset + items.length;
  const hasMore = end < ranked.length;
  return { items, total: ranked.length, cursor: hasMore ? String(end) : null, hasMore };
}

export async function buildSearchDocuments(tx: ReadTx): Promise<SearchDocument[]> {
  return (await collectDocs(tx)).map((doc) => ({
    kind: doc.kind,
    id: doc.id,
    projectId: doc.projectId,
    sourceId: doc.sourceId,
    title: doc.title,
    text: doc.text,
    eventAt: doc.eventAt,
    aiGenerated: doc.aiGenerated,
    superseded: doc.superseded,
  }));
}

export async function buildSearchDocumentsFor(
  tx: ReadTx,
  target: { sessionIds?: string[]; messageIds?: string[]; cardIds?: string[] },
): Promise<SearchDocument[]> {
  const sessionIds = new Set(target.sessionIds ?? []);
  const messageIds = new Set(target.messageIds ?? []);
  const cardIds = new Set(target.cardIds ?? []);
  const messages = new Map<string, MessageRow>();
  const cards = new Map<string, CardRow>();
  const sessions = new Map<string, SessionRow>();

  for (const id of messageIds) {
    const row = await tx.get("messages", id);
    if (row) messages.set(id, row);
  }
  for (const id of cardIds) {
    const row = await tx.get("cards", id);
    if (row) cards.set(id, row);
  }
  for (const sessionId of sessionIds) {
    for (const row of await tx.all("messages", { sessionId })) messages.set(row.id, row);
    for (const row of await tx.all("cards", { sessionId })) cards.set(row.id, row);
    const session = await tx.get("sessions", sessionId);
    if (session) sessions.set(sessionId, session);
  }
  for (const row of messages.values()) {
    if (!sessions.has(row.sessionId)) {
      const session = await tx.get("sessions", row.sessionId);
      if (session) sessions.set(row.sessionId, session);
    }
  }
  for (const row of cards.values()) {
    if (!sessions.has(row.sessionId)) {
      const session = await tx.get("sessions", row.sessionId);
      if (session) sessions.set(row.sessionId, session);
    }
  }

  const atomsByCard = new Map<string, AtomRow[]>();
  const candidateAtomIds = new Set<string>();
  for (const cardId of cards.keys()) {
    const atoms = await tx.all("atoms", { cardId });
    atomsByCard.set(cardId, atoms);
    for (const atom of atoms) candidateAtomIds.add(atom.id);
  }
  const replaced = new Set<string>();
  for (const atomId of candidateAtomIds) {
    if ((await tx.all("atoms", { supersedesAtomId: atomId })).some((atom) => atom.confirmationStatus !== null)) replaced.add(atomId);
  }
  const docs: Doc[] = [];
  for (const row of messages.values()) {
    const session = row.current ? sessions.get(row.sessionId) : undefined;
    if (!session) continue;
    docs.push(makeDoc({ kind: "message", id: row.id, projectId: session.projectId, sourceId: session.sourceId,
      title: session.title ?? row.maskedText.slice(0, 80), text: row.maskedText, eventAt: row.eventAt,
      aiGenerated: false, superseded: false }));
  }
  for (const row of cards.values()) {
    const session = row.status === "ready" ? sessions.get(row.sessionId) : undefined;
    if (!session) continue;
    const atoms = atomsByCard.get(row.id) ?? [];
    const chunk = await tx.get("chunks", row.chunkId);
    const messageById = new Map<string, MessageRow>();
    for (const ref of chunk?.refs ?? []) {
      const message = await tx.get("messages", ref.messageId);
      if (message) messageById.set(message.id, message);
    }
    docs.push(makeDoc({ kind: "card", id: row.id, projectId: row.projectId, sourceId: session.sourceId,
      title: row.title, text: [row.title, row.summary, ...row.keywords, ...row.searchQuestions, ...atoms.map((atom) => atom.text)].join("\n"),
      eventAt: cardEventAt(chunk?.refs ?? [], messageById), aiGenerated: true, superseded: isCardSuperseded(atoms, replaced) }));
  }
  return docs.map((doc) => ({
    kind: doc.kind, id: doc.id, projectId: doc.projectId, sourceId: doc.sourceId, title: doc.title, text: doc.text,
    eventAt: doc.eventAt, aiGenerated: doc.aiGenerated, superseded: doc.superseded,
  }));
}

async function collectDocs(tx: ReadTx): Promise<Doc[]> {
  const messages = await tx.all("messages");
  const sessions = new Map((await tx.all("sessions")).map((s) => [s.id, s]));
  const cards = await tx.all("cards");
  const chunks = new Map((await tx.all("chunks")).map((c) => [c.id, c]));
  const atoms = await tx.all("atoms");
  const messageById = new Map(messages.map((m) => [m.id, m]));

  const atomsByCard = new Map<string, AtomRow[]>();
  for (const a of atoms) {
    const list = atomsByCard.get(a.cardId);
    if (list) list.push(a);
    else atomsByCard.set(a.cardId, [a]);
  }
  const replaced = replacedAtomIds(atoms);

  const docs: Doc[] = [];
  for (const m of messages) {
    const s = m.current ? sessions.get(m.sessionId) : undefined;
    if (!s) continue;
    docs.push(
      makeDoc({
        kind: "message",
        id: m.id,
        projectId: s.projectId,
        sourceId: s.sourceId,
        title: s.title ?? m.maskedText.slice(0, 80),
        text: m.maskedText,
        eventAt: m.eventAt,
        aiGenerated: false,
        superseded: false,
      }),
    );
  }
  for (const c of cards) {
    const s = c.status === "ready" ? sessions.get(c.sessionId) : undefined;
    if (!s) continue;
    const cardAtoms = atomsByCard.get(c.id) ?? [];
    const refs = chunks.get(c.chunkId)?.refs ?? [];
    docs.push(
      makeDoc({
        kind: "card",
        id: c.id,
        projectId: c.projectId,
        sourceId: s.sourceId,
        title: c.title,
        text: [c.title, c.summary, ...c.keywords, ...c.searchQuestions, ...cardAtoms.map((a) => a.text)].join("\n"),
        eventAt: cardEventAt(refs, messageById),
        aiGenerated: true,
        superseded: isCardSuperseded(cardAtoms, replaced),
      }),
    );
  }
  return docs;
}

function makeDoc(d: Omit<Doc, "counts">): Doc {
  const counts = new Map<string, number>();
  for (const t of tokenStream(d.text)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return { ...d, counts };
}

function inScope(d: Doc, q: SearchQuery, kinds: Kind[], actuality: Actuality): boolean {
  if (q.projectIds?.length && !q.projectIds.includes(d.projectId)) return false;
  if (q.sourceIds?.length && !q.sourceIds.includes(d.sourceId)) return false;
  if (!kinds.includes(d.kind)) return false;
  if (q.from || q.to) {
    if (d.eventAt === null) return false;
    if (q.from && d.eventAt < q.from) return false;
    if (q.to && d.eventAt > q.to) return false;
  }
  if (actuality === "current") return !d.superseded;
  if (actuality === "superseded") return d.superseded;
  return true;
}

// An atom replaces its target only once it is suggested or confirmed (confirmationStatus not null).
export function replacedAtomIds(atoms: AtomRow[]): Set<string> {
  return new Set(atoms.flatMap((a) => (a.supersedesAtomId !== null && a.confirmationStatus !== null ? [a.supersedesAtomId] : [])));
}

// `replaced` must come from replacedAtomIds over all atoms, since a replacement may sit on another card.
export function isCardSuperseded(cardAtoms: AtomRow[], replaced: Set<string>): boolean {
  return cardAtoms.some((a) => replaced.has(a.id));
}

// The card's date is the latest event date of the messages its chunk refers to.
export function cardEventAt(refs: ChunkRow["refs"], messageById: Map<string, MessageRow>): string | null {
  return latest(refs.map((r) => messageById.get(r.messageId)?.eventAt ?? null));
}

// Latest non-null date; ISO UTC strings sort lexically.
function latest(dates: (string | null)[]): string | null {
  let out: string | null = null;
  for (const d of dates) if (d !== null && (out === null || d > out)) out = d;
  return out;
}

function byEventDesc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? 1 : -1;
}

// Lowercases and folds ё→е one code point at a time, so indices into the original text stay valid.
export function toSearchHit(doc: SearchDocument, terms: string[]): SearchHit {
  const folded = foldSearchText(doc.text);
  const found = terms.map((t) => folded.indexOf(t)).filter((i) => i >= 0);
  const start = Math.max(0, (found.length ? Math.min(...found) : 0) - SNIPPET_LEAD);
  const end = Math.min(doc.text.length, start + SNIPPET_LEN);
  return {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    snippet: doc.text.slice(start, end),
    highlights: highlightRanges(folded.slice(start, end), terms),
    sourceId: doc.sourceId,
    projectId: doc.projectId,
    eventAt: doc.eventAt,
    aiGenerated: doc.aiGenerated,
    superseded: doc.superseded,
  };
}

// Sorted, non-overlapping [start, end) ranges of every term occurrence.
function highlightRanges(folded: string, terms: string[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const term of terms) {
    for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + 1)) ranges.push([i, i + term.length]);
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const [s, e] of ranges) {
    const last = out[out.length - 1];
    if (last && s < last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}
