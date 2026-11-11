import type { PluginModule, SourceDto } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { SessionRow, SourceRow } from "../rows";

export function toSourceDto(row: SourceRow, sessions: SessionRow[]): SourceDto {
  const mine = sessions.filter((s) => s.sourceId === row.id);
  return {
    id: row.id,
    pluginId: row.pluginId,
    name: row.name,
    root: row.root,
    parserVersion: row.parserVersion,
    // Until the first sync there is no diagnostic yet, so the source reads as ok with nothing to show.
    diagnostic: row.diagnostic ?? { status: "ok", message: "", expected: "" },
    sessionCount: mine.length,
    issues: mine.flatMap((s) => (s.issue ? [s.issue] : [])),
    lastSuccessAt: row.lastSuccessAt,
  };
}

// One source per enabled connector, created on first sight (ING-01). Its first default root is the starting point.
export async function ensureSources(
  repo: Repository,
  enabled: { id: string; module: PluginModule }[],
  platform: "linux" | "win32",
): Promise<void> {
  await repo.write(async (tx) => {
    const known = new Set((await tx.all("sources")).map((s) => s.pluginId));
    for (const { id, module } of enabled) {
      const connector = module.connector;
      if (!connector || known.has(id)) continue;
      await tx.put("sources", {
        id: crypto.randomUUID(),
        pluginId: id,
        name: module.manifest.name,
        root: connector.defaultRoots(platform)[0] ?? "",
        parserVersion: connector.parserVersion,
        diagnostic: null,
        lastSuccessAt: null,
      });
    }
  });
}
