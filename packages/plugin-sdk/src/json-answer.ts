// Reads the JSON in a model's answer: as is, else the content of a fence, else the text from the first "{"
// to the last "}" after a leading <think> block. Nothing is repaired. Returns undefined when no shape reads.
export function parseJsonAnswer(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1];
  const unthought = text.replace(/^\s*<think>[\s\S]*?<\/think>/, "");
  const first = unthought.indexOf("{");
  const last = unthought.lastIndexOf("}");
  const candidates = [text, fenced, first >= 0 && last > first ? unthought.slice(first, last + 1) : undefined];
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next shape.
    }
  }
  return undefined;
}
