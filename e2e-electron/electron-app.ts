import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";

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
  options: { onboarded?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<{ app: ElectronApplication; page: Page }> {
  const runtimeDir = join(profile, "runtime");
  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
  chmodSync(runtimeDir, 0o700);
  const app = await electron.launch({
    executablePath: electronBinary,
    // basic_text never uses D-Bus: e2e must not read or write the host's keyring, and the memory path stays deterministic.
    // x11 instead of headless: Electron 45 segfaults with titleBarOverlay under headless ozone; run under xvfb-run.
    args: [appDir, "--no-sandbox", "--ozone-platform=x11", "--password-store=basic_text"],
    env: {
      ...process.env,
      HOME: profile,
      CODEX_HOME: join(profile, ".codex"),
      CLAUDE_CONFIG_DIR: join(profile, ".claude"),
      XDG_CONFIG_HOME: profile,
      XDG_CACHE_HOME: join(profile, ".cache"),
      XDG_DATA_HOME: join(profile, ".local", "share"),
      XDG_STATE_HOME: join(profile, ".local", "state"),
      XDG_RUNTIME_DIR: runtimeDir,
      SB_TEST_NO_INSTANCE_LOCK: "1",
      ...options.env,
    },
  });
  const page = await app.firstWindow();
  await prepare?.(page);
  if (options.onboarded !== false) {
    // A fresh profile starts in first run; mark it done and reload at "/", the app's own start route
    // (the index route opens /search for an onboarded user). Reloading the current URL would keep /welcome.
    await page.evaluate(() => {
      localStorage.setItem("sb-onboarded", "1");
      history.replaceState(null, "", "/");
    });
    await page.reload();
  }
  return { app, page };
}

// The status lead line of the Обработка screen, whichever state the queue is in.
export const STATUS_LEAD = /Очередь на паузе|Идёт обработка|Всё обработано|Пока нечего обрабатывать|Карточки ждут модель|Есть ошибки|Лимит токенов исчерпан/;

// A main-menu entry by its name; «Обработка» also carries its state text, so the name is matched by prefix.
export function menuLink(page: Page, name: string): Locator {
  return page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name });
}

// Settings is one main-menu entry; its sections are links in «Разделы настроек».
// «Настройки» redirects to /settings/sources; the section is clicked only after that redirect has landed.
export async function openSettings(page: Page, section: string): Promise<void> {
  await menuLink(page, "Настройки").click();
  await expect(page).toHaveURL(/\/settings\/sources$/);
  const link = page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: section, exact: true });
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
}

// One Search result item by its type label («Сообщение» or «Карточка») and a phrase in its text.
export function resultOf(page: Page, type: "Сообщение" | "Карточка", text: string): Locator {
  return page.getByRole("list", { name: "Результаты" }).getByRole("listitem").filter({ hasText: type }).filter({ hasText: text });
}

// The search form is the global one in the title bar. The Search screen must be committed before the text goes in
// (see the same wait in e2e/demo-scenario.spec.ts).
export async function search(page: Page, query: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  const box = page.getByRole("searchbox", { name: "Запрос" });
  await box.fill(query);
  await box.press("Enter");
}
