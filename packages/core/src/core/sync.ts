import { SbError } from "@second-brain/plugin-sdk";
import { discoverSource } from "../import/discover";
import { enqueueImports } from "../import/schedule";
import type { EventBus } from "../plugin-host/events";
import type { PluginHost } from "../plugin-host/host";
import type { Repository } from "../repository";

// ING-01: a manual or scheduled run discovers every enabled connector's sources and queues the selected imports.
export async function syncSources(
  d: { repo: Repository; host: PluginHost; events: EventBus; now: () => Date },
  opts: { sourceId?: string; rescan?: boolean } = {},
): Promise<void> {
  const { repo, host, events, now } = d;
  if (opts.rescan) {
    await repo.write(async (tx) => {
      for (const session of await tx.all("sessions")) {
        if (opts.sourceId === undefined || session.sourceId === opts.sourceId) {
          // A rescan imports the session again even when nothing changed.
          await tx.put("sessions", { ...session, cursor: null, importedStamp: null });
        }
      }
    });
  }
  for (const { id, module, ctx } of host.enabled()) {
    const connector = module.connector;
    if (!connector) continue;
    const sources = await repo.read((tx) => tx.all("sources", { pluginId: id }));
    for (const source of sources) {
      if (opts.sourceId !== undefined && source.id !== opts.sourceId) continue;
      if (!source.root) continue;
      try {
        await discoverSource(repo, source, connector, ctx, now());
        const at = now().toISOString();
        await repo.write(async (tx) => {
          const row = await tx.get("sources", source.id);
          if (row?.diagnostic?.status === "ok") await tx.put("sources", { ...row, lastSuccessAt: at });
        });
      } catch (e) {
        // One failing source must not stop the others (JOB-04); its diagnostic says why nothing was read.
        ctx.logger.error("sync failed", { error: String(e) });
        const code = e instanceof SbError ? e.code : "internal";
        await repo.write(async (tx) => {
          const row = await tx.get("sources", source.id);
          if (!row) return;
          const diagnostic = { status: "unknown_format" as const, message: `Коннектор завершился с ошибкой: ${code}`, expected: row.diagnostic?.expected ?? "" };
          await tx.put("sources", { ...row, diagnostic });
        });
      }
      events.emit({ type: "source.statusChanged", sourceId: source.id });
    }
  }
  await enqueueImports(repo, now(), opts);
}
