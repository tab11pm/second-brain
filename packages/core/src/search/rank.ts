const HALF_LIFE_DAYS = 120;
const DAY_MS = 86_400_000;

// Null when the event date is unknown; a future date counts as age 0.
export function ageInDays(eventAt: string | null, now: Date): number | null {
  if (eventAt === null) return null;
  const ms = Date.parse(eventAt);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, (now.getTime() - ms) / DAY_MS);
}

// fts5Rank is negative (more negative = better match), so the sign is flipped here.
export function combineScore(fts5Rank: number, ageDays: number | null, preferFresh: boolean): number {
  const freshness = preferFresh && ageDays !== null ? 2 ** (-ageDays / HALF_LIFE_DAYS) : 1;
  return -fts5Rank * freshness;
}
