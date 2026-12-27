import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { hostPids as coreHostPids, livePids, makeProfile, menuLink, openSettings, startApp, STATUS_LEAD } from "./electron-app";

let app: ElectronApplication | undefined;
let profile: string | undefined;
// Where shell.json lives: the app's userData, one level below the test profile in an unpackaged build.
let userData = "";

async function launch(profileDir: string): Promise<Page> {
  const started = await startApp(profileDir);
  app = started.app;
  userData = await app.evaluate(({ app }) => app.getPath("userData"));
  await expect(started.page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  return started.page;
}

function hostPids(): number[] {
  return coreHostPids(app!.process().pid!);
}

// Replaces the close dialog's answer in the main process; calls are recorded in a global.
async function stubCloseDialog(answer: number): Promise<void> {
  await app!.evaluate(
    ({ dialog }, response) => {
      const g = globalThis as unknown as { __closeDialogCalls: unknown[] };
      g.__closeDialogCalls = [];
      (dialog as unknown as { showMessageBox: unknown }).showMessageBox = async (...args: unknown[]) => {
        g.__closeDialogCalls.push(args);
        return { response, checkboxChecked: false };
      };
    },
    answer,
  );
}

// Closes the window the way the window manager does. Returns the dialog calls made by that close.
async function closeWindow(): Promise<number> {
  return app!.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.close();
    return ((globalThis as unknown as { __closeDialogCalls: unknown[] }).__closeDialogCalls ?? []).length;
  });
}

function windowCount(): Promise<number> {
  return app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
}

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("memory key storage warns on the model screen", async () => {
  profile = makeProfile();
  const page = await launch(profile);
  await openSettings(page, "Модель");
  await expect(
    page.getByText("Системное хранилище ключей недоступно. Ключ будет храниться только до выхода из приложения."),
  ).toBeVisible();
});

test("first close asks once", async () => {
  profile = makeProfile();
  await launch(profile);
  await stubCloseDialog(1);
  const closed = app!.waitForEvent("close", { timeout: 15_000 });
  expect(await closeWindow()).toBe(1);
  // "Выходить" quits the app; the file is written before the quit.
  await closed;
  app = undefined;
  expect(JSON.parse(readFileSync(join(userData, "shell.json"), "utf8"))).toEqual({ closeAction: "quit" });

  // The saved answer is used: the second launch on the same profile closes without a dialog.
  await launch(profile);
  await stubCloseDialog(1);
  const closedAgain = app!.waitForEvent("close", { timeout: 15_000 });
  expect(await closeWindow()).toBe(0);
  await closedAgain;
  app = undefined;
});

test("escape on the close dialog keeps the window", async () => {
  profile = makeProfile();
  const page = await launch(profile);
  await stubCloseDialog(2);
  expect(await closeWindow()).toBe(1);
  await expect.poll(() => windowCount()).toBe(1);
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  expect(existsSync(join(userData, "shell.json"))).toBe(false);
});

test("host crash shows the error and restart works", async () => {
  profile = makeProfile();
  const page = await launch(profile);
  await expect.poll(() => hostPids().length).toBeGreaterThan(0);
  const [oldHost] = hostPids();
  process.kill(oldHost!, "SIGKILL");

  await expect(page.getByRole("alertdialog").getByText("Ядро остановилось")).toBeVisible();
  await page.getByRole("button", { name: "Перезапустить" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await menuLink(page, "Обработка").click();
  await expect(page.getByRole("main").getByText(STATUS_LEAD)).toBeVisible();
  await expect.poll(() => hostPids().filter((pid) => pid !== oldHost)).not.toEqual([]);
});

test("quit kills a host that ignores stop", async () => {
  profile = makeProfile();
  await launch(profile);
  await expect.poll(() => hostPids().length).toBeGreaterThan(0);
  const [host] = hostPids();
  process.kill(host!, "SIGSTOP");

  const closed = app!.waitForEvent("close", { timeout: 7_000 });
  await app!.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((i) => i.submenu?.items ?? [])
      .find((i) => i.label === "Выйти");
    item?.click();
  });
  await closed;
  app = undefined;
  expect(livePids([host!])).toEqual([]);
});

test("blocks navigation and new windows", async () => {
  profile = makeProfile();
  const page = await launch(profile);
  // The window-open handler hands https links to the system browser; record that instead of opening one.
  await app!.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __external: string[] };
    g.__external = [];
    shell.openExternal = async (url: string) => {
      g.__external.push(url);
    };
  });

  await page.evaluate(() => window.open("https://example.com"));
  await expect
    .poll(() => app!.evaluate(() => (globalThis as unknown as { __external: string[] }).__external))
    .toEqual(["https://example.com/"]);
  expect(await windowCount()).toBe(1);

  await page.evaluate(() => setTimeout(() => (location.href = "https://example.com"), 0));
  await page.waitForTimeout(1000);
  expect(page.url()).toMatch(/^app:\/\/host\//);
  // The cancelled load leaves Playwright waiting on navigation, so the screen is read from the DOM instead.
  await expect.poll(() => page.evaluate(() => document.querySelector("h1")?.textContent)).toBe("Поиск");
});
