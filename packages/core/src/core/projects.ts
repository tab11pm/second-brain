import type { ProjectDto } from "@second-brain/plugin-sdk";
import type { ProjectRow, SessionRow } from "../rows";

export function toProjectDto(p: ProjectRow, sessions: SessionRow[]): ProjectDto {
  const mine = sessions.filter((s) => s.projectId === p.id);
  const perSource = new Map<string, number>();
  for (const s of mine) perSource.set(s.sourceId, (perSource.get(s.sourceId) ?? 0) + 1);
  return {
    id: p.id,
    displayName: p.displayName,
    canonicalPath: p.canonicalPath,
    sources: [...perSource].map(([sourceId, sessionCount]) => ({ sourceId, sessionCount })),
    selected: p.selected,
    importFrom: p.importFrom,
    exclusions: p.exclusions,
    recommendation: p.recommendation,
    isNew: p.isNew,
    sessions: mine.map((s) => ({
      id: s.id,
      externalId: s.externalId,
      title: s.title,
      lastActivityAt: s.lastActivityAt,
      sourceId: s.sourceId,
      missing: s.missingAt !== null,
      issue: s.issue,
    })),
  };
}

// Selected projects first, then the most recent activity; unknown activity goes last (PRJ-01).
export function compareProjects(a: ProjectDto, b: ProjectDto): number {
  const bySelection = Number(b.selected) - Number(a.selected);
  if (bySelection !== 0) return bySelection;
  const x = a.recommendation?.lastActivityAt ?? null;
  const y = b.recommendation?.lastActivityAt ?? null;
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return y.localeCompare(x);
}

// PRJ-03: the other project's mappings and exclusions are kept on the target, without duplicates.
export function mergeProjectRows(target: ProjectRow, other: ProjectRow): ProjectRow {
  const mappings = [...target.mappings];
  for (const m of other.mappings) {
    if (!mappings.some((x) => x.sourceId === m.sourceId && x.projectPath === m.projectPath)) mappings.push(m);
  }
  return { ...target, mappings, exclusions: [...new Set([...target.exclusions, ...other.exclusions])] };
}
