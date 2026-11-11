import type { CardOutput } from "@second-brain/core";
import { describe, expect, test } from "vitest";
import { createFakeLlmFetch } from "./fake-llm";
import { PREPARED_CARDS } from "./seed/prepared-cards";
import { SEED_SESSION_ID } from "./seed/world-files";
import type { DemoFlags } from "./simulator";

const BASE = "https://demo.invalid/v1";
const KEY = "sk-DEMO-not-a-real-key-0000";
const FLAGS: DemoFlags = { keyError: false, offline: false, parserError: false, speed: 0 };

function promptFor(sessionId: string, count: number): string {
  const lines = Array.from({ length: count }, (_, i) => `[m:${sessionId}-${i + 1}] user: сообщение ${i + 1}`);
  return [`Session: ${sessionId}`, "Project: atlas-api", ...lines].join("\n");
}

function chat(fetchFn: typeof fetch, user: string, key = KEY): Promise<Response> {
  return fetchFn(`${BASE}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "demo-model",
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
    }),
  });
}

async function outputOf(res: Response): Promise<CardOutput> {
  const body = (await res.json()) as { choices: { message: { content: string } }[] };
  return JSON.parse(body.choices[0]?.message.content ?? "{}") as CardOutput;
}

function llm(flags: Partial<DemoFlags> = {}): typeof fetch {
  return createFakeLlmFetch({ flags: () => ({ ...FLAGS, ...flags }), prepared: PREPARED_CARDS });
}

describe("fake LLM endpoint", () => {
  test("fake llm 401 on keyError", async () => {
    const res = await chat(llm({ keyError: true }), promptFor(SEED_SESSION_ID.atlasJwt, 5));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { message: "Invalid API key (Демо)" } });
  });

  test("fake llm throws on offline", async () => {
    await expect(chat(llm({ offline: true }), promptFor(SEED_SESSION_ID.atlasJwt, 5))).rejects.toThrow("Failed to fetch");
  });

  test("answers /models and returns the prepared card with positional refs resolved", async () => {
    const fetchFn = llm();
    const models = await fetchFn(`${BASE}/models`, { headers: { authorization: `Bearer ${KEY}` } });
    expect(models.status).toBe(200);
    const res = await chat(fetchFn, promptFor(SEED_SESSION_ID.atlasJwt, 5));
    expect(res.status).toBe(200);
    const decision = (await outputOf(res)).cards[0]?.atoms.find((a) => a.type === "decision");
    expect(decision?.refs).toEqual([`m:${SEED_SESSION_ID.atlasJwt}-5`]);
  });

  test("infra card cites a missing message on the first attempt and a real one on retry", async () => {
    const fetchFn = llm();
    const user = promptFor(SEED_SESSION_ID.infraKey, 6);
    const refsOf = async (res: Response) =>
      (await outputOf(res)).cards[0]?.atoms.flatMap((a) => a.refs) ?? [];
    const first = await refsOf(await chat(fetchFn, user));
    const second = await refsOf(await chat(fetchFn, user));
    expect(first.every((r) => r === "m:does-not-exist")).toBe(true);
    expect(second).toContain(`m:${SEED_SESSION_ID.infraKey}-6`);
  });

  test("unknown session gets a synthesized card that cites its first message", async () => {
    const res = await chat(llm(), promptFor("unknown-session", 2));
    const card = (await outputOf(res)).cards[0];
    expect(card?.title.startsWith("Заметка: ")).toBe(true);
    expect(card?.atoms[0]?.refs).toEqual(["m:unknown-session-1"]);
  });
});
