import type { ProjectDto, ProjectSelection } from "@second-brain/plugin-sdk";

// A project's period and exclusions as the user edits them, before they are saved.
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
