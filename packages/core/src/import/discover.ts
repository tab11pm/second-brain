import type { ConnectorCapability, DiscoveredSession, PluginContext } from "@second-brain/plugin-sdk";
import type { Repository } from "../repository";
import type { ProjectRow, SessionRow, SourceRow } from "../rows";
import { stampOf } from "./schedule";

// Reads headers only: message bodies are fetched later by importSession.
export async function discoverSource(
  repo: Repository,
  source: SourceRow,
  connector: ConnectorCapability,
  ctx: PluginContext,
  now: Date,
): Promise<{ newProjectIds: string[] }> {
  // Connector calls run before repo.write: the write callback may only use tx operations.
  const diagnostic = await connector.diagnose(ctx, source.root);
  if (diagnostic.status !== "ok") {
    // An unavailable source is not proof that its sessions disappeared, so sessions are left alone.
    await repo.write(async (tx) => {
      const row = await tx.get("sources", source.id);
      if (row) await tx.put("sources", { ...row, diagnostic });
    });
    return { newProjectIds: [] };
  }
  const found = await connector.discover(ctx, source.root);
  const at = now.toISOString();

  return repo.write(async (tx) => {
    const row = await tx.get("sources", source.id);
    if (row) await tx.put("sources", { ...row, diagnostic });
    const projects = await tx.all("projects");
    const sessions = await tx.all("sessions", { sourceId: source.id });
    // A tombstone ("delete and exclude", §9.2) keeps the session out of the rediscovered list.
    const excluded = new Set((await tx.all("tombstones", { sourceId: source.id })).map((t) => t.externalId));
    const newProjectIds: string[] = [];
    const touched = new Set<string>();
    const seen = new Set<string>();

    for (const d of found) {
      seen.add(d.externalId);
      if (excluded.has(d.externalId)) continue;
      // Matching is per source: the same path or name in another source is a different project (PRJ-03/04).
      let project = projects.find((p) => p.mappings.some((m) => m.sourceId === source.id && m.projectPath === d.projectPath));
      if (!project) {
        project = newProject(source.id, d.projectPath, at);
        projects.push(project);
        newProjectIds.push(project.id);
      }
      touched.add(project.id);
      const existing = sessions.find((s) => s.externalId === d.externalId);
      if (existing) {
        if (d.sizeBytes < existing.sizeBytes) existing.cursor = null;
        Object.assign(existing, sessionFields(d), { missingAt: null });
      } else {
        sessions.push({
          id: crypto.randomUUID(),
          sourceId: source.id,
          projectId: project.id,
          externalId: d.externalId,
          ...sessionFields(d),
          cursor: null,
          missingAt: null,
          issue: null,
          processedThroughOrder: -1,
        } satisfies SessionRow);
      }
    }

    // Not found now is marked, never deleted (ING-06).
    for (const s of sessions) if (!seen.has(s.externalId) && s.missingAt === null) s.missingAt = at;

    for (const p of projects) {
      if (!touched.has(p.id)) continue;
      const mine = sessions.filter((s) => s.projectId === p.id);
      p.recommendation = {
        reason: "recent_activity",
        sourceId: source.id,
        lastActivityAt: latest(mine.map((s) => s.lastActivityAt)),
        sizeBytes: mine.reduce((sum, s) => sum + s.sizeBytes, 0),
      };
      await tx.put("projects", p);
    }
    for (const s of sessions) await tx.put("sessions", s);
    return { newProjectIds };
  });
}

function sessionFields(d: DiscoveredSession) {
  return { title: d.title, locator: d.locator, lastActivityAt: d.lastActivityAt, sizeBytes: d.sizeBytes, stamp: stampOf(d) };
}

function newProject(sourceId: string, projectPath: string, at: string): ProjectRow {
  return {
    id: crypto.randomUUID(),
    displayName: projectPath.split(/[\\/]/).filter(Boolean).pop() ?? projectPath,
    canonicalPath: projectPath,
    mappings: [{ sourceId, projectPath }],
    selected: false,
    importFrom: null,
    exclusions: [],
    recommendation: null,
    isNew: true,
    createdAt: at,
  };
}

function latest(dates: (string | null)[]): string | null {
  return dates.reduce<string | null>(
    (best, d) => (d !== null && (best === null || Date.parse(d) > Date.parse(best)) ? d : best),
    null,
  );
}
