export type Period = "m3" | "all";
export type Forms = [one: string, few: string, many: string];

const RU_PLURAL = new Intl.PluralRules("ru-RU");

export function plural(n: number, forms: Forms): string {
  const form = RU_PLURAL.select(n);
  return form === "one" ? forms[0] : form === "few" ? forms[1] : forms[2];
}

// "3 карточки", "1 карточка", "11 карточек"; the number uses the Russian grouping.
export function count(n: number, forms: Forms): string {
  return `${n.toLocaleString("ru-RU")} ${plural(n, forms)}`;
}

// The start of the period as an ISO instant; "all" has no lower bound.
export function periodSince(period: Period, now: Date): string | undefined {
  if (period === "all") return undefined;
  const since = new Date(now);
  since.setMonth(since.getMonth() - 3);
  return since.toISOString();
}

// "10 ноября"; the year is added only when it is not the current one.
export function formatDay(iso: string | null, now: Date): string {
  if (iso === null) return "";
  const d = new Date(iso);
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

function isSameDay(iso: string, now: Date): boolean {
  const d = new Date(iso);
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

// "сегодня в 14:32" for today, "10 ноября в 14:32" otherwise.
export function formatWhen(iso: string | null, now: Date, today: string, at: string): string {
  if (iso === null) return "";
  if (isSameDay(iso, now)) return `${today} ${at} ${formatTime(iso)}`;
  return `${formatDay(iso, now)} ${at} ${formatTime(iso)}`;
}
