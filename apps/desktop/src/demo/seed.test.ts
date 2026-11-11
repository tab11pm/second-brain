import { DEFAULT_MAX_INPUT_CHARS, chunkMessages, maskSecrets } from "@second-brain/core";
import { FIXTURE_ROOT } from "@second-brain/example-plugin-template";
import { describe, expect, test } from "vitest";
import { PREPARED_CARDS } from "./seed/prepared-cards";
import { SEED_SESSION_ID, seedWorldFiles } from "./seed/world-files";

const FAKE_KEY = "sk-DEMO-not-a-real-key-0000";

interface ParsedMessage {
  id: string;
  text: string;
  timestamp: string | undefined;
}

interface ParsedSession {
  id: string;
  cwd: string;
  source: "codex" | "claude";
  messages: ParsedMessage[];
}

function parse(files: Record<string, string>): ParsedSession[] {
  return Object.entries(files).map(([path, content]) => {
    const lines = content
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    if (path.includes("/.codex/")) {
      const [meta, ...rest] = lines;
      return {
        id: String(meta?.id),
        cwd: String(meta?.cwd),
        source: "codex",
        messages: rest.map((l) => ({
          id: String(l.id),
          text: String(l.content),
          timestamp: l.timestamp as string | undefined,
        })),
      };
    }
    const first = lines[0];
    return {
      id: String(first?.sessionId),
      cwd: String(first?.cwd),
      source: "claude",
      messages: lines.map((l) => ({
        id: String(l.uuid),
        text: String((l.message as { content: string }).content),
        timestamp: l.timestamp as string | undefined,
      })),
    };
  });
}

// The template's JSON-session fixtures share the disk but are not Codex or Claude Code sessions.
const sessions = parse(
  Object.fromEntries(Object.entries(seedWorldFiles()).filter(([path]) => !path.startsWith(`${FIXTURE_ROOT}/`))),
);

describe("demo seed (§12.2)", () => {
  test("seed counts: 3 projects, 12 sessions, 60 messages, 15 prepared cards", () => {
    expect(new Set(sessions.map((s) => s.cwd)).size).toBe(3);
    expect(new Set(sessions.map((s) => s.source)).size).toBe(2);
    expect(sessions).toHaveLength(12);
    expect(sessions.reduce((n, s) => n + s.messages.length, 0)).toBe(60);
    expect(Object.keys(PREPARED_CARDS)).toHaveLength(15);
  });

  test("seed contains no real-looking tokens except the fake demo key", () => {
    const flagged = Object.values(seedWorldFiles())
      .flatMap((content) => content.trimEnd().split("\n"))
      .filter((line) => maskSecrets(line).findings.length > 0);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toContain(FAKE_KEY);
  });

  test("seed has the required special cases", () => {
    const atlas = sessions.filter((s) => s.cwd.endsWith("/atlas-api"));
    const messages = sessions.flatMap((s) => s.messages);
    expect(Math.max(...atlas.flatMap((s) => s.messages.map((m) => m.text.length)))).toBeGreaterThanOrEqual(5000);
    expect(messages.filter((m) => m.timestamp === undefined)).toHaveLength(1);
    expect(messages.some((m) => m.text.includes("ERR_CONNECTION_REFUSED") && m.text.includes("src/auth/session.ts"))).toBe(true);
    expect(messages.some((m) => m.text.includes("ё"))).toBe(true);
    expect(
      sessions.some((s) => s.cwd.endsWith("/infra-scripts") && s.messages.some((m) => m.text.includes(FAKE_KEY))),
    ).toBe(true);
  });

  test("atlas-api is the most recent project, then pixel-notes, then infra-scripts", () => {
    const latest = (name: string) =>
      Math.max(
        ...sessions
          .filter((s) => s.cwd.endsWith(`/${name}`))
          .flatMap((s) => s.messages.map((m) => Date.parse(m.timestamp ?? "")))
          .filter(Number.isFinite),
      );
    expect(latest("atlas-api")).toBeGreaterThan(latest("pixel-notes"));
    expect(latest("pixel-notes")).toBeGreaterThan(latest("infra-scripts"));
  });

  test("the superseding atom quotes the exact text of the older decision", () => {
    const older = PREPARED_CARDS[`${SEED_SESSION_ID.atlasJwt}#0`]?.cards[0]?.atoms.find((a) => a.type === "decision");
    const newer = PREPARED_CARDS[`${SEED_SESSION_ID.atlasHttpOnly}#0`]?.cards[0]?.atoms.find((a) => a.supersedes);
    expect(older?.text).toBeDefined();
    expect(newer?.supersedes).toBe(older?.text);
  });

  test("every prepared card points at a real chunk and at positions inside it", () => {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    for (const [key, output] of Object.entries(PREPARED_CARDS)) {
      const [id, index] = key.split("#");
      const session = byId.get(id ?? "");
      if (!session) throw new Error(`no session for ${key}`);
      const chunks = chunkMessages(
        session.messages.map((m) => ({ id: m.id, text: maskSecrets(m.text).text })),
        DEFAULT_MAX_INPUT_CHARS,
      );
      const chunk = chunks[Number(index)];
      if (!chunk) throw new Error(`no chunk for ${key}`);
      for (const atom of output.cards[0]?.atoms ?? []) {
        for (const ref of atom.refs) {
          if (ref.startsWith("#")) expect(Number(ref.slice(1)), key).toBeLessThan(chunk.refs.length);
        }
      }
    }
  });
});
