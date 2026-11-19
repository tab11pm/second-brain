import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CloseAction } from "@second-brain/core-host/bridge";

const FILE = "shell.json";

// Anything unreadable or unknown counts as "not set", so the close dialog shows again.
export function readCloseAction(dir: string): CloseAction | null {
  try {
    const v = (JSON.parse(readFileSync(join(dir, FILE), "utf8")) as { closeAction?: unknown }).closeAction;
    return v === "background" || v === "quit" ? v : null;
  } catch {
    return null;
  }
}

export function writeCloseAction(dir: string, a: CloseAction): void {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, FILE);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify({ closeAction: a }), { mode: 0o600 });
  renameSync(tmp, file);
}
