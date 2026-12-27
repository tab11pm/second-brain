export interface Segment {
  text: string;
  mark: boolean;
}

// Slices a snippet by [start, end) ranges into plain segments. Ranges are sorted and clipped here,
// so the caller renders them as React text nodes and never as markup.
export function markSegments(text: string, ranges: [number, number][]): Segment[] {
  const out: Segment[] = [];
  let pos = 0;
  for (const [s, e] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const start = Math.max(pos, Math.min(s, text.length));
    const end = Math.min(e, text.length);
    if (end <= start) continue;
    if (start > pos) out.push({ text: text.slice(pos, start), mark: false });
    out.push({ text: text.slice(start, end), mark: true });
    pos = end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), mark: false });
  return out;
}

const LEAD = 30;
const BROKEN_START = /^[\p{Ll}\p{P}]/u;

// Cuts a snippet to a window that starts at a word boundary, about LEAD characters before the first highlight,
// so the match stays in the visible lines. A snippet that starts mid-word gets "… " and loses the broken word.
export function fitSnippet(text: string, ranges: [number, number][]): { text: string; highlights: [number, number][] } {
  const firstSpace = text.search(/\s/);
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  // A broken first word is dropped unless a match sits in it.
  const dropWord = BROKEN_START.test(text) && firstSpace > 0 && sorted.every(([s]) => s > firstSpace);
  // Lowest cut: after the broken first word, or the text start.
  const base = dropWord ? firstSpace + 1 : 0;
  let start = base;
  if (sorted.length > 0) {
    const first = Math.min(sorted[0]![0], text.length);
    const want = Math.max(base, first - LEAD);
    if (want > base) {
      // Prefer the first word boundary inside the lead, else the last one before it.
      let cut = -1;
      for (let i = want; i < first; i++) if (/\s/.test(text[i]!)) { cut = i; break; }
      if (cut >= 0) start = cut + 1;
      else start = Math.max(base, text.lastIndexOf(" ", want) + 1);
    }
  }
  const prefix = start > 0 ? "… " : "";
  const highlights = sorted
    .map(([s, e]): [number, number] => [Math.max(s, start) - start + prefix.length, Math.min(e, text.length) - start + prefix.length])
    .filter(([s, e]) => e > s);
  return { text: prefix + text.slice(start), highlights };
}
