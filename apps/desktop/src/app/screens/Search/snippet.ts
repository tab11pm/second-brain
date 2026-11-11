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
