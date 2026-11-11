import { ru } from "../../i18n/ru";

// Local calendar date of an ISO UTC string; an unknown date is shown as such, never invented.
export function localDate(iso: string | null): string {
  return iso === null ? ru["search.dateUnknown"]! : new Date(iso).toLocaleDateString("ru-RU");
}
