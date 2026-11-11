import type { Money, ProjectDto, SourceDto } from "@second-brain/plugin-sdk";
import { ru } from "./i18n/ru";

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

export function formatMoney(m: Money): string {
  return `${m.amount.toLocaleString("ru-RU", { maximumFractionDigits: 6 })} ${m.currency}`;
}

// A project in two sources shows as two rows with one name, so each row names its source.
export function sourceNames(p: ProjectDto, sources: SourceDto[]): string {
  return p.sources.flatMap((s) => sources.find((x) => x.id === s.sourceId)?.name ?? []).join(", ");
}
