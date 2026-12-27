import { describe, expect, it } from "vitest";
import { fitSnippet, markSegments } from "./snippet";

// The marked text of a fitted snippet, as the user sees it.
const marked = (text: string, ranges: [number, number][]) =>
  markSegments(text, ranges)
    .filter((s) => s.mark)
    .map((s) => s.text);

describe("fitSnippet", () => {
  it("keeps a snippet that starts at the text start and needs no window", () => {
    const r = fitSnippet("Выбрали FTS5 для поиска", [[8, 12]]);
    expect(r).toEqual({ text: "Выбрали FTS5 для поиска", highlights: [[8, 12]] });
  });

  it("drops the broken first word of a mid-word start without highlights", () => {
    expect(fitSnippet("ссия: переход на httpOnly cookie", [])).toEqual({
      text: "… переход на httpOnly cookie",
      highlights: [],
    });
  });

  it("cuts a long lead to a word boundary so the match stays visible, with the marks shifted", () => {
    const text = "Сессию решено перенести из базы данных и больше никуда не отдавать localStorage в httpOnly cookie, а изменяющие запросы защитить";
    const at = text.indexOf("localStorage");
    const r = fitSnippet(text, [[at, at + 12]]);
    expect(r.text.startsWith("… ")).toBe(true);
    expect(r.text.length).toBeLessThan(text.length);
    expect(marked(r.text, r.highlights)).toEqual(["localStorage"]);
    expect(r.text.slice(r.highlights[0]![0], r.highlights[0]![1])).toBe("localStorage");
  });

  it("keeps Cyrillic offsets exact when a window is cut", () => {
    const text = "Длинный предварительный текст про базу данных и потом слово поиск в конце фразы";
    const at = text.indexOf("поиск");
    const r = fitSnippet(text, [[at, at + 5]]);
    expect(marked(r.text, r.highlights)).toEqual(["поиск"]);
  });

  it("keeps emoji offsets exact (UTF-16 units) when a window is cut", () => {
    const text = "🙂🙂🙂 много лишних слов перед 🚀 ракетой и словом localStorage в конце";
    const at = text.indexOf("localStorage");
    const r = fitSnippet(text, [[at, at + 12]]);
    expect(marked(r.text, r.highlights)).toEqual(["localStorage"]);
  });

  it("keeps several highlights, dropping only those cut away", () => {
    const text = "первое совпадение здесь, потом много текста без совпадений вообще совсем далеко FTS5 и JWT";
    const a = text.indexOf("первое");
    const b = text.indexOf("FTS5");
    const c = text.indexOf("JWT");
    const r = fitSnippet(text, [[a, a + 6], [b, b + 4], [c, c + 3]]);
    // The window is anchored to the first match, so all three stay in the text.
    expect(marked(r.text, r.highlights)).toEqual(["первое", "FTS5", "JWT"]);
  });

  it("keeps a match inside a broken first word", () => {
    const r = fitSnippet("ссия: FTS5 здесь", [[0, 4]]);
    expect(r).toEqual({ text: "ссия: FTS5 здесь", highlights: [[0, 4]] });
  });

  it("drops a broken first word even when the match is right after it", () => {
    const r = fitSnippet("ссия: FTS5 здесь", [[6, 10]]);
    expect(r.text).toBe("… FTS5 здесь");
    expect(marked(r.text, r.highlights)).toEqual(["FTS5"]);
  });
});
