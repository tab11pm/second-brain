import type { SearchQuery } from "@second-brain/plugin-sdk";

// The search state lives in the URL, so a reload or the back button restores it.
export type Kind = "card" | "message";
export type Actuality = NonNullable<SearchQuery["actuality"]>;

export const ACTUALITIES: readonly Actuality[] = ["current", "superseded", "all"];
export const KINDS: readonly Kind[] = ["card", "message"];

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface SearchParams {
  q: string;
  projects: string[];
  sources: string[];
  kinds: Kind[];
  from: string;
  to: string;
  actuality: Actuality;
  fresh: boolean;
  cursor: string | null;
  id: string | null;
}

export function parseSearchParams(sp: URLSearchParams): SearchParams {
  const day = (name: string) => {
    const v = sp.get(name) ?? "";
    return DAY.test(v) ? v : "";
  };
  return {
    q: sp.get("q") ?? "",
    projects: sp.getAll("project"),
    sources: sp.getAll("source"),
    kinds: sp.getAll("kind").filter((k): k is Kind => KINDS.some((known) => known === k)),
    from: day("from"),
    to: day("to"),
    actuality: ACTUALITIES.find((a) => a === sp.get("actuality")) ?? "current",
    fresh: sp.get("fresh") === "1",
    cursor: sp.get("cursor"),
    id: sp.get("id"),
  };
}

export function toSearchParams(p: SearchParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (p.q) sp.set("q", p.q);
  for (const v of p.projects) sp.append("project", v);
  for (const v of p.sources) sp.append("source", v);
  for (const v of p.kinds) sp.append("kind", v);
  if (p.from) sp.set("from", p.from);
  if (p.to) sp.set("to", p.to);
  if (p.actuality !== "current") sp.set("actuality", p.actuality);
  if (p.fresh) sp.set("fresh", "1");
  if (p.cursor) sp.set("cursor", p.cursor);
  if (p.id) sp.set("id", p.id);
  return sp;
}

// Filters that a new search changes; cursor and open record do not count.
export function formKey(p: SearchParams): string {
  return toSearchParams({ ...p, cursor: null, id: null }).toString();
}

// Empty filter lists mean "no filter". Dates are whole UTC days.
export function toSearchQuery(p: SearchParams): SearchQuery {
  return {
    text: p.q.trim(),
    projectIds: p.projects.length ? p.projects : undefined,
    sourceIds: p.sources.length ? p.sources : undefined,
    kinds: p.kinds.length ? p.kinds : undefined,
    from: p.from ? `${p.from}T00:00:00.000Z` : undefined,
    to: p.to ? `${p.to}T23:59:59.999Z` : undefined,
    actuality: p.actuality,
    preferFresh: p.fresh,
    cursor: p.cursor ?? undefined,
  };
}
