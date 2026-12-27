import { foldSearchText } from "./tokenize";

export function toFtsQuery(input: string): string | null {
  const phrases: string[] = [];
  for (const raw of foldSearchText(input).split(/[^\p{L}\p{N}_./\\:*-]+/u)) {
    const word = Array.from(raw.replace(/\*/g, "").replace(/^[./\\:-]+|[./\\:-]+$/g, "")).slice(0, 64).join("");
    if (!/[\p{L}\p{N}]/u.test(word)) continue;
    phrases.push(raw.includes("*") ? `"${word}"*` : `"${word}"`);
    if (phrases.length === 16) break;
  }
  return phrases.length ? phrases.join(" ") : null;
}
