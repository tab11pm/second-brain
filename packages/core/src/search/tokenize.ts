const SPLIT = /[^\p{L}\p{N}_./\\:-]+/u;
const EDGE = /^[./\\:-]+|[./\\:-]+$/g;

// A token with separators also yields its path segments and its atoms, so `session.ts` finds `src/auth/session.ts`.
function parts(token: string): string[] {
  if (!/[./\\:-]/.test(token)) return [token];
  const out = [token];
  for (const seg of token.split(/[/\\:]/)) {
    const s = seg.replace(EDGE, "");
    if (s) out.push(s);
  }
  for (const atom of token.split(/[./\\:-]/)) if (atom) out.push(atom);
  return out;
}

// Every occurrence, in order. Term frequency for ranking is counted over this list.
export function tokenStream(text: string): string[] {
  const norm = text.normalize("NFKC").toLowerCase().replace(/ё/g, "е");
  return norm.split(SPLIT).flatMap((raw) => {
    const token = raw.replace(EDGE, "");
    return token ? parts(token) : [];
  });
}

export function tokenize(text: string): string[] {
  return [...new Set(tokenStream(text))];
}

export function foldSearchText(text: string): string {
  return Array.from(text, (char) => {
    const compatible = char.normalize("NFKC");
    const stable = compatible.length === char.length ? compatible : char;
    const lower = stable.toLowerCase();
    return lower.length === stable.length ? lower.replace(/ё/g, "е") : stable;
  }).join("");
}
