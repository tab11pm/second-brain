import type { AtomDto, ExcerptDto, RecordDto } from "@second-brain/plugin-sdk";
import type { ReadTx } from "../repository";
import type { CardRow } from "../rows";
import { cardEventAt, isCardSuperseded, replacedAtomIds } from "../search/search";

// Null when the id is neither a ready card nor a message of a known session.
export async function readRecord(tx: ReadTx, id: string): Promise<RecordDto | null> {
  const card = await tx.get("cards", id);
  if (card?.status === "ready") return readCard(tx, card);
  const message = await tx.get("messages", id);
  if (!message) return null;
  const session = await tx.get("sessions", message.sessionId);
  if (!session) return null;
  return {
    kind: "message",
    id: message.id,
    sessionId: session.id,
    projectId: session.projectId,
    sourceId: session.sourceId,
    role: message.role,
    text: message.maskedText,
    eventAt: message.eventAt,
    revision: message.revision,
    aiGenerated: false,
  };
}

async function readCard(tx: ReadTx, card: CardRow): Promise<RecordDto | null> {
  const session = await tx.get("sessions", card.sessionId);
  if (!session) return null;
  const chunk = await tx.get("chunks", card.chunkId);
  const messageById = new Map((await tx.all("messages")).map((m) => [m.id, m]));
  const atoms = await tx.all("atoms");
  const cardAtoms = atoms.filter((a) => a.cardId === card.id);
  const dtoAtoms: AtomDto[] = cardAtoms.map((a) => ({
    id: a.id,
    type: a.type,
    text: a.text,
    evidence: a.evidenceRefs.flatMap((messageId) => {
      const m = messageById.get(messageId);
      return m ? [{ messageId, sessionId: m.sessionId, eventAt: m.eventAt }] : [];
    }),
    supersedesAtomId: a.supersedesAtomId,
    confirmationStatus: a.confirmationStatus,
  }));
  return {
    kind: "card",
    id: card.id,
    title: card.title,
    summary: card.summary,
    keywords: card.keywords,
    searchQuestions: card.searchQuestions,
    atoms: dtoAtoms,
    projectId: card.projectId,
    sessionId: card.sessionId,
    sourceId: session.sourceId,
    eventAt: cardEventAt(chunk?.refs ?? [], messageById),
    superseded: isCardSuperseded(cardAtoms, replacedAtomIds(atoms)),
    aiGenerated: true,
    processorVersion: card.processorVersion,
    promptVersion: card.promptVersion,
    modelId: card.modelId,
    createdAt: card.createdAt,
  };
}

// The window is taken over current messages. A non-current target takes the place of its current
// revision (same externalMessageId, same order), so it stays in the window and keeps its position.
export async function readExcerpt(tx: ReadTx, messageId: string, before: number, after: number): Promise<ExcerptDto | null> {
  const target = await tx.get("messages", messageId);
  if (!target) return null;
  const session = await tx.get("sessions", target.sessionId);
  if (!session) return null;
  const current = (await tx.all("messages", { sessionId: session.id, current: true })).filter(
    (m) => m.externalMessageId !== target.externalMessageId,
  );
  const ordered = [...current, target].sort((a, b) => a.order - b.order);
  const at = ordered.findIndex((m) => m.id === target.id);
  return {
    targetMessageId: target.id,
    sessionId: session.id,
    projectId: session.projectId,
    sourceId: session.sourceId,
    messages: ordered.slice(Math.max(0, at - before), at + after + 1).map((m) => ({
      id: m.id,
      role: m.role,
      order: m.order,
      text: m.maskedText,
      eventAt: m.eventAt,
      isTarget: m.id === target.id,
    })),
  };
}
