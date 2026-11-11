import { SbError } from "@second-brain/plugin-sdk";
import { processCardJob } from "../cards/process-card";
import { importSession } from "../import/import-session";
import type { EventBus } from "../plugin-host/events";
import type { PluginHost } from "../plugin-host/host";
import type { Repository } from "../repository";
import type { JobRow } from "../rows";
import type { ActiveProvider } from "./provider";

export interface HandlerDeps {
  repo: Repository;
  host: PluginHost;
  events: EventBus;
  now: () => Date;
  activeProvider: () => Promise<ActiveProvider | null>;
}

// Job handlers for the runner. Each finished run announces what it changed.
export function createHandlers(d: HandlerDeps) {
  const { repo, host, events, now } = d;

  async function runImport(job: JobRow, signal: AbortSignal): Promise<void> {
    const sessionId = job.payload.sessionId;
    if (sessionId === undefined) throw new Error("import job without sessionId");
    const session = await repo.read((tx) => tx.get("sessions", sessionId));
    if (!session) return; // nothing left to import, as importSession also decides
    const source = await repo.read((tx) => tx.get("sources", session.sourceId));
    const entry = source ? host.enabled().find((e) => e.id === source.pluginId) : undefined;
    if (!entry?.module.connector) {
      throw new SbError({ code: "source_unavailable", message: "Источник недоступен", retryable: true });
    }
    await importSession(repo, job, entry.module.connector, entry.ctx, signal, now());
    if (signal.aborted) return;
    events.emit({ type: "import.completed", sourceId: session.sourceId, projectId: session.projectId });
    events.emit({ type: "record.changed", recordId: sessionId });
  }

  async function runCard(job: JobRow, signal: AbortSignal): Promise<void> {
    const active = await d.activeProvider();
    if (!active) throw new SbError({ code: "provider_not_configured", message: "Провайдер не настроен", retryable: true });
    await processCardJob({ repo, provider: active.provider, ctx: active.ctx, config: active.config, now }, job, signal);
    const chunkId = job.payload.chunkId;
    if (chunkId === undefined) return;
    const cards = await repo.read((tx) => tx.all("cards", { chunkId }));
    for (const card of cards) events.emit({ type: "card.updated", cardId: card.id });
  }

  return { import: runImport, card: runCard };
}
