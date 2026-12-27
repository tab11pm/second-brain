import { rmSync } from "node:fs";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { makeProfile, menuLink, openSettings, startApp } from "./electron-app";

// Collects every CSP violation of the document, from before its first script runs.
const collector = () => {
  const w = window as unknown as { __violations: unknown[] };
  w.__violations = [];
  document.addEventListener("securitypolicyviolation", (e) => {
    w.__violations.push({
      effectiveDirective: e.effectiveDirective,
      blockedURI: e.blockedURI,
      sample: e.sample,
    });
  });
};

interface Violation {
  effectiveDirective: string;
  blockedURI: string;
  sample: string;
}

let app: ElectronApplication | undefined;
let profile: string | undefined;

async function launch(): Promise<Page> {
  profile = makeProfile();
  const started = await startApp(profile, (page) => page.addInitScript(collector));
  app = started.app;
  return started.page;
}

function violationsOf(page: Page): Promise<Violation[]> {
  return page.evaluate(() => (window as unknown as { __violations: Violation[] }).__violations);
}

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("no CSP violations across all screens", async () => {
  const page = await launch();
  for (const name of ["Поиск", "Проекты", "Обработка"]) {
    await menuLink(page, name).click();
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  }
  for (const section of ["Источники", "Плагины", "Модель", "Подключение агентов", "Данные и копии"]) {
    await openSettings(page, section);
    await expect(page.getByRole("heading", { level: 1, name: section, exact: true })).toBeVisible();
  }

  // Status renders its stage table and Model a DetailsCard; the plugin page sends a toast (sonner) to the status screen.
  await menuLink(page, "Обработка").click();
  await expect(page.getByRole("heading", { level: 2, name: "По этапам" })).toBeVisible();
  await openSettings(page, "Модель");
  await expect(page.getByRole("heading", { name: "Расход" })).toBeVisible();
  await page.evaluate(() => {
    history.pushState(null, "", "/p/missing");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByText("Страница плагина недоступна: плагин отключён или не установлен.")).toBeVisible();

  const violations = await violationsOf(page);
  expect(
    violations.map((v) => `${v.effectiveDirective} ${v.blockedURI} ${v.sample}`),
    "CSP violations",
  ).toEqual([]);
});

test("inline script is blocked", async () => {
  const page = await launch();
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  await page.evaluate(() => {
    const s = document.createElement("script");
    s.textContent = "window.__ran = 1";
    document.head.append(s);
  });
  expect(await page.evaluate(() => (window as unknown as { __ran?: number }).__ran)).toBeUndefined();
  const scriptViolations = (await violationsOf(page)).filter((v) => v.effectiveDirective === "script-src-elem");
  expect(scriptViolations).toHaveLength(1);
});
