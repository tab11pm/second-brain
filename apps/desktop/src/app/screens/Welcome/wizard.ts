import type { CoreClient } from "@second-brain/plugin-sdk";
import type { Draft } from "../../project-draft";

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

export type Preset = "all" | "month" | "quarter" | "custom";

// A preset starts from a local calendar day, as the date input shows it (yyyy-mm-dd).
// A day missing in the target month is clamped to its last day (31 Mar minus a month is 28/29 Feb).
export function presetDate(preset: "month" | "quarter", now = new Date()): string {
  const target = now.getMonth() - (preset === "month" ? 1 : 3);
  const lastDay = new Date(now.getFullYear(), target + 1, 0).getDate();
  const d = new Date(now.getFullYear(), target, Math.min(now.getDate(), lastDay));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The period a saved draft matches; anything else is a custom period.
export function presetOf(d: Draft): Preset {
  if (d.mode === "all") return "all";
  if (d.date === presetDate("month")) return "month";
  if (d.date === presetDate("quarter")) return "quarter";
  return "custom";
}
