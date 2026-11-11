import "fake-indexeddb/auto";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { PARSER_ERROR_TARGET, SEED_SESSION_ID, seedWorldFiles } from "./seed/world-files";
import { createSimulator } from "./simulator";
import { createWorld, type World } from "./world";

const CODEX = "/home/demo/.codex/sessions";

async function filesUnder(world: World, dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await world.list(dir)) {
    out.push(...(entry.kind === "dir" ? await filesUnder(world, entry.path) : [entry.path]));
  }
  return out;
}

async function setup() {
  const world = await createWorld(`sim-${crypto.randomUUID()}`);
  const onReset = vi.fn(async () => {});
  return { world, onReset, sim: createSimulator({ world, onReset }) };
}

const countMessages = (text: string) => text.split("\n").filter((line) => line.includes('"type":"message"')).length;

beforeEach(() => localStorage.clear());

describe("demo simulator", () => {
  test("addNewProject creates file under new cwd", async () => {
    const { world, sim } = await setup();
    await sim.addNewProject();
    const matches: string[] = [];
    for (const path of await filesUnder(world, CODEX)) {
      if ((await world.readText(path)).includes(`"cwd":"/home/demo/work/billing-sandbox"`)) matches.push(path);
    }
    expect(matches).toHaveLength(1);
  });

  test("addNewMessages leaves the second line unterminated until the next call", async () => {
    const { world, sim } = await setup();
    const path = `${CODEX}/2026/11/09/rollout-${SEED_SESSION_ID.atlasConnRefused}.jsonl`;
    const before = await world.readText(path);
    await sim.addNewMessages();
    const once = await world.readText(path);
    expect(once.startsWith(before)).toBe(true);
    expect(once.endsWith("\n")).toBe(false);
    expect(countMessages(once) - countMessages(before)).toBe(2);
    await sim.addNewMessages();
    const twice = await world.readText(path);
    expect(twice.startsWith(`${once}\n`)).toBe(true);
    expect(countMessages(twice) - countMessages(before)).toBe(4);
  });

  test("parserError corrupts one pixel-notes line and turning it off restores the seed", async () => {
    const { world, sim } = await setup();
    const { path, line } = PARSER_ERROR_TARGET;
    const original = seedWorldFiles()[path];
    sim.setFlag("parserError", true);
    await vi.waitFor(async () => expect(await world.readText(path)).not.toBe(original));
    const broken = (await world.readText(path)).split("\n")[line] ?? "";
    expect(() => JSON.parse(broken)).toThrow();
    sim.setFlag("parserError", false);
    await vi.waitFor(async () => expect(await world.readText(path)).toBe(original));
  });

  test("resetDemo restores seed, clears sb-* storage and calls onReset", async () => {
    const { world, sim, onReset } = await setup();
    sim.setFlag("keyError", true);
    localStorage.setItem("theme", "dark");
    await sim.addNewProject();
    await world.write("/scratch.txt", "x");
    await sim.resetDemo();
    expect(onReset).toHaveBeenCalledOnce();
    expect(sim.flags()).toEqual({ keyError: false, offline: false, parserError: false, speed: 1 });
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(await world.stat("/scratch.txt")).toBeNull();
    const seed = seedWorldFiles();
    for (const [path, content] of Object.entries(seed)) expect(await world.readText(path)).toBe(content);
    expect(await filesUnder(world, CODEX)).toHaveLength(Object.keys(seed).filter((p) => p.startsWith(CODEX)).length);
  });
});
