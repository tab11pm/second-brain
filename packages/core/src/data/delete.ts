import { SbError, type TombstoneDto } from "@second-brain/plugin-sdk";
import { transition } from "../jobs/machine";
import type { EventBus } from "../plugin-host/events";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";

const notFound = (message: string) => new SbError({ code: "not_found", message, retryable: false });
const UNFINISHED: JobRow["state"][] = ["queued", "running", "retry_wait"];

// §8: removes the session with its messages, chunks, cards and atoms, and cancels its unfinished jobs.
// §9.2: "exclude" leaves a tombstone that stops the session from being imported again.
export async function deleteSession(
  d: { repo: Repository; events: EventBus; now: () => Date },
  sessionId: string,
  o: { exclude: boolean },
): Promise<void> {
  const at = d.now();
  const cancelled = await d.repo.write(async (tx) => {
    const session = await tx.get("sessions", sessionId);
    if (!session) throw notFound("Сессия не найдена");
    for (const m of await tx.all("messages", { sessionId })) await tx.delete("messages", m.id);
    for (const c of await tx.all("chunks", { sessionId })) await tx.delete("chunks", c.id);
    for (const card of await tx.all("cards", { sessionId })) {
      for (const a of await tx.all("atoms", { cardId: card.id })) await tx.delete("atoms", a.id);
      await tx.delete("cards", card.id);
    }
    await tx.delete("sessions", sessionId);

    const out: JobRow[] = [];
    for (const state of UNFINISHED) {
      for (const job of await tx.all("jobs", { state })) {
        if (job.payload.sessionId !== sessionId) continue;
        const next = transition(job, { type: "cancel" }, at);
        await tx.put("jobs", next);
        out.push(next);
      }
    }
    if (o.exclude) {
      await tx.put("tombstones", {
        id: crypto.randomUUID(),
        scope: "session",
        sourceId: session.sourceId,
        externalId: session.externalId,
        reason: "user_excluded",
        createdAt: at.toISOString(),
      });
    }
    return out;
  });
  d.events.emit({ type: "record.changed", recordId: sessionId });
  for (const job of cancelled) d.events.emit({ type: "job.changed", jobId: job.id });
}

export async function listTombstones(repo: Repository): Promise<TombstoneDto[]> {
  const rows = await repo.read((tx) => tx.all("tombstones"));
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function removeTombstone(repo: Repository, id: string): Promise<void> {
  await repo.write(async (tx) => {
    if (!(await tx.get("tombstones", id))) throw notFound("Исключение не найдено");
    await tx.delete("tombstones", id);
  });
}
