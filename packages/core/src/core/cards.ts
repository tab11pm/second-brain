import { SbError } from "@second-brain/plugin-sdk";
import { newJob, openJobKeys } from "../import/schedule";
import type { EventBus } from "../plugin-host/events";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";

export async function confirmSupersedes(d: { repo: Repository; events: EventBus }, atomId: string): Promise<void> {
  const cardId = await d.repo.write(async (tx) => {
    const atom = await tx.get("atoms", atomId);
    if (!atom) throw new SbError({ code: "not_found", message: "Атом не найден", retryable: false });
    if (atom.supersedesAtomId === null || atom.confirmationStatus !== "suggested") {
      throw new SbError({ code: "invalid_state", message: "Подтвердить можно только предложенную замену", retryable: false });
    }
    await tx.put("atoms", { ...atom, confirmationStatus: "confirmed" });
    return atom.cardId;
  });
  d.events.emit({ type: "card.updated", cardId });
}

// AI-05: one card job per chunk of the project whose messages are all current. The old cards stay
// visible until processCardJob publishes the new ones.
export async function rebuildCards(d: { repo: Repository; events: EventBus; now: () => Date }, projectId: string): Promise<void> {
  const at = d.now().toISOString();
  const created = await d.repo.write(async (tx) => {
    if (!(await tx.get("projects", projectId))) {
      throw new SbError({ code: "not_found", message: "Проект не найден", retryable: false });
    }
    const open = await openJobKeys(tx, "card");
    const out: JobRow[] = [];
    for (const session of await tx.all("sessions", { projectId })) {
      const currentIds = new Set((await tx.all("messages", { sessionId: session.id, current: true })).map((m) => m.id));
      for (const chunk of await tx.all("chunks", { sessionId: session.id })) {
        if (!chunk.refs.every((r) => currentIds.has(r.messageId))) continue;
        const key = `card:${chunk.id}:rebuild:${at}`;
        if (open.has(key)) continue;
        const job = newJob("card", key, { chunkId: chunk.id, sessionId: session.id }, projectId, at);
        await tx.put("jobs", job);
        out.push(job);
      }
    }
    return out;
  });
  for (const job of created) d.events.emit({ type: "job.changed", jobId: job.id });
}
