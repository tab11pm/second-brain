import type { FileDto } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { AtomRow } from "../rows";
import { cardEventAt } from "../search/search";
import { fileStamp } from "./backup";

const ATOM_LABELS: Record<AtomRow["type"], string> = {
  fact: "Факт",
  decision: "Решение",
  problem: "Проблема",
  solution: "Исправление",
  constraint: "Ограничение",
};

// Only ready cards are exported. Each card carries its date (null when unknown) and the provenance of its evidence.
export async function exportData(d: { repo: Repository; now: () => Date }, format: "json" | "markdown"): Promise<FileDto> {
  const now = d.now();
  const snap = await d.repo.read(async (tx) => ({
    projects: await tx.all("projects"),
    sessions: await tx.all("sessions"),
    messages: await tx.all("messages"),
    chunks: await tx.all("chunks"),
    atoms: await tx.all("atoms"),
    cards: await tx.all("cards", { status: "ready" }),
  }));
  const projects = new Map(snap.projects.map((p) => [p.id, p]));
  const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
  const messages = new Map(snap.messages.map((m) => [m.id, m]));
  const chunks = new Map(snap.chunks.map((c) => [c.id, c]));

  const evidence = (messageId: string) => {
    const message = messages.get(messageId);
    const session = message && sessions.get(message.sessionId);
    return message && session ? [{ messageId, sessionExternalId: session.externalId, eventAt: message.eventAt }] : [];
  };
  const cards = snap.cards.map((card) => {
    const session = sessions.get(card.sessionId);
    return {
      card,
      atoms: snap.atoms.filter((a) => a.cardId === card.id),
      eventAt: cardEventAt(chunks.get(card.chunkId)?.refs ?? [], messages),
      projectName: projects.get(card.projectId)?.displayName ?? "",
      sessionName: session?.title ?? session?.externalId ?? "",
    };
  });
  const stamp = fileStamp(now);

  if (format === "json") {
    const body = {
      format: "second-brain-export",
      schemaVersion: 1,
      exportedAt: now.toISOString(),
      projects: snap.projects.map((p) => ({ id: p.id, displayName: p.displayName, canonicalPath: p.canonicalPath })),
      cards: cards.map(({ card, atoms, eventAt }) => ({
        id: card.id,
        projectId: card.projectId,
        title: card.title,
        summary: card.summary,
        keywords: card.keywords,
        searchQuestions: card.searchQuestions,
        eventAt,
        atoms: atoms.map((a) => ({ type: a.type, text: a.text, evidenceRefs: a.evidenceRefs.flatMap(evidence) })),
      })),
    };
    return { filename: `second-brain-export-${stamp}.json`, mime: "application/json", content: JSON.stringify(body, null, 2) };
  }

  const blocks = cards.map(({ card, atoms, eventAt, projectName, sessionName }) =>
    [
      `## ${card.title}`,
      card.summary,
      atoms.map((a) => `- **${ATOM_LABELS[a.type]}:** ${a.text}`).join("\n"),
      `Источник: ${projectName} / ${sessionName} / ${eventAt?.slice(0, 10) ?? "дата неизвестна"}`,
    ]
      .filter((part) => part !== "")
      .join("\n\n"),
  );
  return {
    filename: `second-brain-export-${stamp}.md`,
    mime: "text/markdown",
    content: ["# Second Brain — экспорт", ...blocks].join("\n\n") + "\n",
  };
}
