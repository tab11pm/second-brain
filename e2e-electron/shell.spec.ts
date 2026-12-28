import { rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { appDir, livePids, makeProfile, menuLink, openSettings, startApp, STATUS_LEAD, utilityTree } from "./electron-app";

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

test("opens the window on app://host and shows the search screen", async () => {
  const page = await launch();
  expect(page.url()).toMatch(/^app:\/\/host\//);
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
});

test("core host answers through the channel", async () => {
  const page = await launch();
  await menuLink(page, "Обработка").click();
  await expect(page.getByRole("main").getByText(STATUS_LEAD)).toBeVisible();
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

test("the window has titleBarOverlay in effect", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  // The overlay API exists only when the window really has titleBarOverlay; headless it may be missing.
  const visible = await page.evaluate(() => (navigator as { windowControlsOverlay?: { visible: boolean } }).windowControlsOverlay?.visible ?? null);
  if (visible !== null) {
    expect(visible).toBe(true);
    return;
  }
  const drag = await page.getByRole("banner").evaluate((el) => getComputedStyle(el).getPropertyValue("-webkit-app-region"));
  expect(drag).toBe("drag");
});

test("tray icon is a real image in the build", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  const icon = join(appDir, "electron", "assets", "tray.png");
  const empty = await app!.evaluate(({ nativeImage }, p) => nativeImage.createFromPath(p).isEmpty(), icon);
  expect(empty).toBe(false);
});

test("the page is denied notifications", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  const result = await page.evaluate(() => Notification.requestPermission());
  expect(result).toBe("denied");
});

test("copy writes the MCP config to the clipboard; reading the clipboard stays denied", async () => {
  const page = await launch();
  await expect(menuLink(page, "Настройки")).toBeVisible();
  const previous = await app!.evaluate(({ clipboard }) => clipboard.readText());
  try {
    await openSettings(page, "Подключение агентов");
    // The config section, by its accessible name: the screen has another block too.
    const section = page.getByRole("region", { name: "Конфигурация клиента" });
    const config = await section.locator("pre").textContent();
    expect(config).toBeTruthy();
    // A real click is a user gesture: the copy goes through the permission the app grants.
    await section.getByRole("button", { name: "Скопировать", exact: true }).click();
    await expect(section.getByRole("status").filter({ hasText: "Скопировано" })).toBeVisible();
    expect(await app!.evaluate(({ clipboard }) => clipboard.readText())).toBe(config);
    const read = await page.evaluate(() => navigator.clipboard.readText().then(() => "read", () => "refused"));
    expect(read).toBe("refused");
  } finally {
    await app!.evaluate(({ clipboard }, text) => clipboard.writeText(text), previous);
  }
});

// The menu's last link sits on the panels' bottom edge, and its first item on their top edge (mockup: both at y=790 and 52).
async function menuEdges(page: Page): Promise<{ settingsBottom: number; panelBottom: number; firstTop: number; panelTop: number }> {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Основное меню"]')!;
    const settings = nav.querySelector('a[href="/settings"]')!.getBoundingClientRect();
    const first = nav.querySelector("ul a")!.getBoundingClientRect();
    const panel = document.querySelector("main")!.firstElementChild!.getBoundingClientRect();
    return { settingsBottom: settings.bottom, panelBottom: panel.bottom, firstTop: first.top, panelTop: panel.top };
  });
}

// Resizes the window's content area and waits until the layout has followed (two frames after the new width).
async function setContent(page: Page, width: number): Promise<void> {
  await app!.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]?.setContentSize(w, 800), width);
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

test("on Настройки the menu's edges line up with the panels, wide and narrow", async () => {
  const page = await launch();
  await setContent(page, 1280);
  await menuLink(page, "Настройки").click();
  await expect(page).toHaveURL(/\/settings\//);
  await expect(page.getByRole("heading", { level: 1, name: "Источники" })).toBeVisible();
  const wide = await menuEdges(page);
  expect(Math.abs(wide.settingsBottom - wide.panelBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(wide.firstTop - wide.panelTop)).toBeLessThanOrEqual(1);
  // Settings: the section panel is 240px (mockup 226–466), the content starts at 474.
  const columns = await page.evaluate(() => {
    const sections = document.querySelector('[aria-label="Разделы настроек"]')!.parentElement!.getBoundingClientRect();
    const content = document.querySelector(".panel-read")!.getBoundingClientRect();
    return { width: Math.round(sections.width), contentLeft: Math.round(content.left) };
  });
  expect(columns).toEqual({ width: 240, contentLeft: 474 });
  // Below 1180px the labels go and the menu is an icon column; the edges still line up.
  await setContent(page, 1024);
  const narrow = await menuEdges(page);
  expect(Math.abs(narrow.settingsBottom - narrow.panelBottom)).toBeLessThanOrEqual(1);
  expect(Math.abs(narrow.firstTop - narrow.panelTop)).toBeLessThanOrEqual(1);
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
