import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, type ElectronApplication, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const electronBinary: string = require("electron");
export const appDir = fileURLToPath(new URL("../apps/desktop/dist", import.meta.url));

interface Proc {
  pid: number;
  ppid: number;
  stat: string;
  args: string;
}

function processes(): Proc[] {
  return execFileSync("ps", ["-eo", "pid=,ppid=,stat=,args="], { encoding: "utf8" })
    .split("\n")
    .flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
      return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), stat: m[3]!, args: m[4]! }] : [];
    });
}

// Utility processes anywhere under the Electron main process (the core host and the network service).
function utilityProcs(root: number): Proc[] {
  const all = processes();
  const found: Proc[] = [];
  let frontier = [root];
  while (frontier.length > 0) {
    const children = all.filter((p) => frontier.includes(p.ppid));
    frontier = children.map((p) => p.pid);
    found.push(...children.filter((p) => p.args.includes("utility-sub-type")));
  }
  return found;
}

export function utilityTree(root: number): number[] {
  return utilityProcs(root).map((p) => p.pid);
}

// The core host is the node.mojom.NodeService utility process; the network service is a different one.
export function hostPids(root: number): number[] {
  return utilityProcs(root)
    .filter((p) => p.args.includes("node.mojom.NodeService"))
    .map((p) => p.pid);
}

// A zombie has exited; only live processes count.
export function livePids(pids: number[]): number[] {
  const all = processes();
  return pids.filter((pid) => all.some((p) => p.pid === pid && !p.stat.startsWith("Z")));
}

export function makeProfile(): string {
  return mkdtempSync(join(tmpdir(), "sb-electron-e2e-"));
}

// `prepare` runs before the page loads, so init scripts see the first document.
export async function startApp(
  profile: string,
  prepare?: (page: Page) => Promise<unknown>,
): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    executablePath: electronBinary,
    // basic_text never uses D-Bus: e2e must not read or write the host's keyring, and the memory path stays deterministic.
    args: [appDir, "--no-sandbox", "--ozone-platform=headless", "--password-store=basic_text"],
    env: { ...process.env, SB_TEST_NO_INSTANCE_LOCK: "1", XDG_CONFIG_HOME: profile },
  });
  const page = await app.firstWindow();
  await prepare?.(page);
  // A fresh profile starts in first run; mark it done so the test lands on the status screen.
  await page.evaluate(() => localStorage.setItem("sb-onboarded", "1"));
  await page.reload();
  return { app, page };
}
