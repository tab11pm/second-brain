import {
  CODEX_ROOT,
  PARSER_ERROR_TARGET,
  messageLine,
  seedWorldFiles,
  sessionPath,
  sessionText,
  type SeedSession,
} from "./seed/world-files";
import type { World } from "./world";

export interface DemoFlags {
  keyError: boolean;
  offline: boolean;
  parserError: boolean;
  speed: 1 | 5 | 0; // 0 = instant
}

export interface Simulator {
  flags(): DemoFlags;
  setFlag<K extends keyof DemoFlags>(k: K, v: DemoFlags[K]): void;
  addNewMessages(): Promise<void>;
  addNewProject(): Promise<void>;
  resetDemo(): Promise<void>;
}

const FLAGS_KEY = "sb-demo-flags";
const DEFAULT_FLAGS: DemoFlags = { keyError: false, offline: false, parserError: false, speed: 1 };
const ATLAS_CWD = "/home/demo/work/atlas-api";
const BILLING_CWD = "/home/demo/work/billing-sandbox";

export function createSimulator(o: { world: World; onReset: () => Promise<void> }): Simulator {
  const { world } = o;
  // World changes run one at a time, so a flag change cannot land after a reset that was requested later.
  let queue: Promise<void> = Promise.resolve();
  function enqueue(task: () => Promise<void>): Promise<void> {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  }

  function readFlags(): DemoFlags {
    try {
      const raw = localStorage.getItem(FLAGS_KEY);
      return raw === null ? DEFAULT_FLAGS : { ...DEFAULT_FLAGS, ...(JSON.parse(raw) as Partial<DemoFlags>) };
    } catch {
      return DEFAULT_FLAGS;
    }
  }

  async function applyParserError(on: boolean): Promise<void> {
    const { path, line } = PARSER_ERROR_TARGET;
    const original = seedWorldFiles()[path] ?? "";
    if (!on) {
      await world.write(path, original);
      return;
    }
    const lines = original.split("\n");
    lines[line] = '{"type":"message","id":';
    await world.write(path, lines.join("\n"));
  }

  return {
    flags: readFlags,

    setFlag(k, v) {
      try {
        localStorage.setItem(FLAGS_KEY, JSON.stringify({ ...readFlags(), [k]: v }));
      } catch {
        // Blocked storage: nothing is kept, so the next read returns the defaults.
      }
      if (k === "parserError") {
        enqueue(() => applyParserError(v as boolean)).catch((err: unknown) => {
          console.error("demo: parser error flag was not applied", err);
        });
      }
    },

    addNewMessages: () =>
      enqueue(async () => {
        const target = await newestCodexSession(world, ATLAS_CWD);
        if (!target) return;
        const count = target.content.split("\n").filter(Boolean).length - 1;
        const session = { source: "codex", id: target.id, cwd: ATLAS_CWD } as const;
        const at = new Date().toISOString();
        const first = messageLine(session, {
          id: `${target.id}-${count + 1}`,
          role: "user",
          text: "Добавь проверку истёкшей сессии в src/auth/session.ts и тест на неё.",
          timestamp: at,
        });
        const second = messageLine(session, {
          id: `${target.id}-${count + 2}`,
          role: "assistant",
          text: "Готово: проверка expiresAt перед ответом, тест добавлен. Запусти npm test в atlas-api.",
          timestamp: at,
        });
        // The last line is written without its newline (ING-05); the next call completes it first.
        const separator = target.content === "" || target.content.endsWith("\n") ? "" : "\n";
        await world.append(target.path, `${separator}${first}\n${second}`);
      }),

    addNewProject: () =>
      enqueue(async () => {
        const session: SeedSession = {
          source: "codex",
          id: crypto.randomUUID(),
          cwd: BILLING_CWD,
          startedAt: new Date().toISOString(),
          messages: [
            { role: "user", text: "Песочница для биллинга: проверим округление сумм в invoice.ts." },
            { role: "assistant", text: "Округляем до копеек на каждой строке или только в конце счёта?" },
            { role: "user", text: "В конце счёта, иначе сумма расходится с выпиской." },
          ],
        };
        await world.write(sessionPath(session), sessionText(session));
      }),

    resetDemo: () =>
      enqueue(async () => {
        await world.reset();
        clearDemoStorage();
        await o.onReset();
      }),
  };
}

function clearDemoStorage(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
      (k): k is string => k !== null && k.startsWith("sb-"),
    );
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Blocked storage has nothing to clear.
  }
}

async function filesUnder(world: World, dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await world.list(dir)) {
    out.push(...(entry.kind === "dir" ? await filesUnder(world, entry.path) : [entry.path]));
  }
  return out;
}

// The Codex session of the given cwd that started most recently (by session_meta.started_at).
async function newestCodexSession(
  world: World,
  cwd: string,
): Promise<{ path: string; id: string; content: string } | undefined> {
  let newest: { path: string; id: string; content: string; startedAt: string } | undefined;
  for (const path of await filesUnder(world, CODEX_ROOT)) {
    const content = await world.readText(path);
    const meta = JSON.parse(content.split("\n")[0] ?? "") as { id: string; cwd: string; started_at: string };
    if (meta.cwd !== cwd) continue;
    if (!newest || meta.started_at > newest.startedAt) newest = { path, id: meta.id, content, startedAt: meta.started_at };
  }
  return newest;
}
