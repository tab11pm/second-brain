import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { appDir, livePids, makeProfile, startApp, utilityTree } from "./electron-app";

let app: ElectronApplication | undefined;
let profile: string | undefined;

async function launch(): Promise<Page> {
  profile = makeProfile();
  const started = await startApp(profile);
  app = started.app;
  return started.page;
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
