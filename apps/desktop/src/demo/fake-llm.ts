import type { CardOutput } from "@second-brain/core";
import { BROKEN_FIRST_ATTEMPT_KEY, type PreparedCards } from "./seed/prepared-cards";
import type { DemoFlags } from "./simulator";

// Demo provider (Демо): an OpenAI-compatible endpoint that answers from prepared cards.
const DELAY_MS: Record<DemoFlags["speed"], number> = { 1: 800, 5: 160, 0: 0 };
const SESSION_LINE = /^Session: (.+)$/m;
const MESSAGE_LINE = /^\[m:([^\]]+)\] \w+: (.*)$/gm;

interface ChatBody {
  messages: { role: string; content: string }[];
}

export function createFakeLlmFetch(o: { flags: () => DemoFlags; prepared: PreparedCards }): typeof fetch {
  // Chunk index per session: distinct prompts in the order they arrive, so a retry of the same chunk gets the same index.
  const chunkIndexes = new Map<string, Map<string, number>>();
  const attempts = new Map<string, number>();

  function indexOf(session: string, prompt: string): number {
    let seen = chunkIndexes.get(session);
    if (!seen) chunkIndexes.set(session, (seen = new Map()));
    let index = seen.get(prompt);
    if (index === undefined) {
      index = seen.size;
      seen.set(prompt, index);
    }
    return index;
  }

  async function chat(init: RequestInit | undefined): Promise<Response> {
    const body = JSON.parse(String(init?.body)) as ChatBody;
    const user = body.messages.find((m) => m.role === "user")?.content ?? "";
    const session = SESSION_LINE.exec(user)?.[1] ?? "";
    const messages = [...user.matchAll(MESSAGE_LINE)];
    const key = `${session}#${indexOf(session, user)}`;
    const attempt = attempts.get(key) ?? 0;
    attempts.set(key, attempt + 1);

    let card = o.prepared[key] ?? synthesize(messages.map((m) => m[2] ?? ""));
    if (key === BROKEN_FIRST_ATTEMPT_KEY && attempt === 0) card = citeMissing(card);
    const content = JSON.stringify(resolveRefs(card, messages.map((m) => m[1] ?? "")));
    const promptChars = body.messages.reduce((n, m) => n + m.content.length, 0);
    return json({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: Math.ceil(promptChars / 4), completion_tokens: Math.ceil(content.length / 4) },
    });
  }

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const flags = o.flags();
    if (flags.offline) throw new TypeError("Failed to fetch");
    await delay(DELAY_MS[flags.speed] ?? 0, init?.signal);
    if (flags.keyError || !/^Bearer\s+\S+/.test(new Headers(init?.headers).get("authorization") ?? "")) {
      return json({ error: { message: "Invalid API key (Демо)" } }, 401);
    }
    if (method === "GET" && url.endsWith("/models")) return json({ data: [{ id: "demo-model" }] });
    if (method === "POST" && url.endsWith("/chat/completions")) return chat(init);
    return json({ error: { message: "Not found (Демо)" } }, 404);
  }) as typeof fetch;
}

// Refs "#n" become m:<id> of the n-th message line; anything else (e.g. m:does-not-exist) passes through unchanged.
function resolveRefs(card: CardOutput, ids: string[]): CardOutput {
  return {
    cards: card.cards.map((c) => ({
      ...c,
      atoms: c.atoms.map((a) => ({
        ...a,
        refs: a.refs.map((ref) => {
          const id = /^#(\d+)$/.exec(ref) ? ids[Number(ref.slice(1))] : undefined;
          return id === undefined ? ref : `m:${id}`;
        }),
      })),
    })),
  };
}

function citeMissing(card: CardOutput): CardOutput {
  return {
    cards: card.cards.map((c) => ({ ...c, atoms: c.atoms.map((a) => ({ ...a, refs: ["m:does-not-exist"] })) })),
  };
}

// Used for sessions without a prepared card: one fact that cites the first message.
function synthesize(texts: string[]): CardOutput {
  const first = (texts[0] ?? "").trim();
  const keywords = [...new Set(first.split(/[^\p{L}\p{N}_-]+/u).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .slice(0, 3);
  return {
    cards: [
      {
        title: `Заметка: ${first.slice(0, 40)}`,
        summary: first.slice(0, 160),
        keywords,
        searchQuestions: [],
        atoms: [{ type: "fact", text: first.slice(0, 160), refs: ["#0"] }],
      },
    ],
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function abortError(): DOMException {
  return new DOMException("The operation was aborted.", "AbortError");
}

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(abortError());
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
