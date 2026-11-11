// Bump when the packing or cut rules change, so stored chunk references are not reused across versions.
export const CHUNKING_VERSION = "1";

export interface ChunkRef {
  messageId: string;
  start: number;
  end: number;
}

// Splits text into [start, end) ranges of at most max UTF-16 units; empty text is one [0, 0) range.
function pieces(text: string, max: number): [number, number][] {
  if (text.length === 0) return [[0, 0]];
  const out: [number, number][] = [];
  let start = 0;
  while (start < text.length) {
    let end = text.length;
    if (text.length - start > max) {
      // Cut after the last space that keeps the piece within [0.8 * max, max].
      const space = text.lastIndexOf(" ", start + max - 1);
      end = space >= start && space + 1 - start >= max * 0.8 ? space + 1 : start + max;
    }
    out.push([start, end]);
    start = end;
  }
  return out;
}

export function chunkMessages(
  msgs: { id: string; text: string }[],
  maxChars: number,
): { refs: ChunkRef[] }[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new RangeError("maxChars must be an integer >= 1");
  const chunks: { refs: ChunkRef[] }[] = [];
  let current: { refs: ChunkRef[] } | undefined;
  let size = 0;
  for (const msg of msgs) {
    for (const [start, end] of pieces(msg.text, maxChars)) {
      if (!current || size + (end - start) > maxChars) {
        current = { refs: [] };
        chunks.push(current);
        size = 0;
      }
      current.refs.push({ messageId: msg.id, start, end });
      size += end - start;
    }
  }
  return chunks;
}
