import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test, type ElectronApplication, type Page } from "@playwright/test";

const require = createRequire(import.meta.url);
const electronBinary: string = require("electron");
const appDir = fileURLToPath(new URL("../apps/desktop/dist", import.meta.url));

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

// Utility processes (the core host) anywhere under the Electron main process.
function utilityTree(root: number): number[] {
  const all = processes();
  const found: number[] = [];
  let frontier = [root];
  while (frontier.length > 0) {
    const children = all.filter((p) => frontier.includes(p.ppid));
    frontier = children.map((p) => p.pid);
    found.push(...children.filter((p) => p.args.includes("utility-sub-type")).map((p) => p.pid));
  }
  return found;
}

// A zombie has exited; only live processes count.
function livePids(pids: number[]): number[] {
  const all = processes();
  return pids.filter((pid) => all.some((p) => p.pid === pid && !p.stat.startsWith("Z")));
}

let app: ElectronApplication | undefined;
let profile: string | undefined;

async function launch(): Promise<Page> {
  profile = mkdtempSync(join(tmpdir(), "sb-electron-e2e-"));
  app = await electron.launch({
    executablePath: electronBinary,
    args: [appDir, "--no-sandbox", "--ozone-platform=headless"],
    env: { ...process.env, SB_TEST_NO_INSTANCE_LOCK: "1", XDG_CONFIG_HOME: profile },
  });
  const page = await app.firstWindow();
  // A fresh profile starts in first run; mark it done so the test lands on the status screen.
  await page.evaluate(() => localStorage.setItem("sb-onboarded", "1"));
  await page.reload();
  return page;
}

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("opens the window on app://host and shows the status screen", async () => {
  const page = await launch();
  expect(page.url()).toMatch(/^app:\/\/host\//);
  await expect(page.getByRole("heading", { name: "Состояние" })).toBeVisible();
});

test("core host answers through the channel", async () => {
  const page = await launch();
  await expect(page.getByText(/Очередь (работает|на паузе)/).first()).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("quit stops the core host", async () => {
  await launch();
  const main = app!.process().pid!;
  await expect.poll(() => utilityTree(main).length).toBeGreaterThan(0);
  const hosts = utilityTree(main);

  await app!.close();
  app = undefined;

  await expect.poll(() => livePids(hosts)).toEqual([]);
});

test("tray icon is a real image in the build", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { name: "Состояние" })).toBeVisible();
  const icon = join(appDir, "electron", "assets", "tray.png");
  const empty = await app!.evaluate(({ nativeImage }, p) => nativeImage.createFromPath(p).isEmpty(), icon);
  expect(empty).toBe(false);
});

test("the page is denied permission requests", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { name: "Состояние" })).toBeVisible();
  const result = await page.evaluate(() => Notification.requestPermission());
  expect(result).toBe("denied");
});

test("the application menu is Russian and quits on Ctrl+Q", async () => {
  await launch();
  const items = await app!.evaluate(({ Menu }) => {
    const out: { label: string; accelerator?: string; role?: string }[] = [];
    const walk = (menu: Electron.Menu | null) => {
      for (const item of menu?.items ?? []) {
        out.push({ label: item.label, accelerator: item.accelerator ?? undefined, role: item.role });
        walk(item.submenu ?? null);
      }
    };
    walk(Menu.getApplicationMenu());
    return out;
  });
  expect(items).toContainEqual(expect.objectContaining({ label: "Выйти", accelerator: "CmdOrCtrl+Q" }));
  expect(items.some((i) => i.role === "toggleDevTools")).toBe(false);
});
