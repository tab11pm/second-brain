import type { CoreClient, ProjectDto, ProjectSelection } from "@second-brain/plugin-sdk";
import { ru } from "../../i18n/ru";

// What the user picked on a project in the wizard, before it is saved on leaving the period step.
export interface Draft {
  selected: boolean;
  mode: "all" | "date";
  date: string; // YYYY-MM-DD, used when mode is "date"
  exclusions: string[];
}

export function draftFrom(p: ProjectDto): Draft {
  return {
    selected: p.selected,
    mode: p.importFrom === null ? "all" : "date",
    date: p.importFrom?.slice(0, 10) ?? "",
    exclusions: p.exclusions,
  };
}

export function toSelection(d: Draft): ProjectSelection {
  return {
    selected: d.selected,
    importFrom: d.mode === "date" && d.date !== "" ? `${d.date}T00:00:00.000Z` : null,
    exclusions: d.exclusions,
  };
}

// Discovery enqueues imports for selected projects, so the saved selection is cleared first:
// nothing may be read before the user confirms the import (J-01).
export async function discover(core: CoreClient): Promise<void> {
  const projects = await core.listProjects();
  await Promise.all(
    projects
      .filter((p) => p.selected)
      .map((p) => core.updateProjectSelection(p.id, { selected: false, importFrom: p.importFrom, exclusions: p.exclusions })),
  );
  await core.runSync();
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} ${ru["unit.kb"]}`;
  return `${(bytes / 1024 / 1024).toFixed(1)} ${ru["unit.mb"]}`;
}

// Local date and size of the recent activity behind a recommendation.
export function formatActivity(p: ProjectDto): string {
  const r = p.recommendation;
  if (r === null) return "";
  const date = r.lastActivityAt === null ? ru["project.dateUnknown"] : new Date(r.lastActivityAt).toLocaleDateString("ru-RU");
  return `${date} · ${formatSize(r.sizeBytes)}`;
}
