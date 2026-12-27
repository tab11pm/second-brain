import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { hostPids, makeProfile, menuLink, openSettings, resultOf, search, startApp } from "./electron-app";

const examplePlugin = fileURLToPath(new URL("../examples/json-session-plugin/dist", import.meta.url));
let profile: string | undefined;
let app: ElectronApplication | undefined;
let upgradePlugin: string | undefined;

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  if (upgradePlugin) rmSync(upgradePlugin, { recursive: true, force: true });
  upgradePlugin = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("inspects and installs a trusted external plugin, imports fixture data, and supports safe mode", async () => {
  profile = makeProfile();
  const invalidPlugin = mkdtempSync(join(tmpdir(), "sb-invalid-plugin-"));
  cpSync(examplePlugin, invalidPlugin, { recursive: true });
  const invalidManifest = JSON.parse(readFileSync(join(invalidPlugin, "plugin.json"), "utf8")) as { apiVersionRange: string };
  invalidManifest.apiVersionRange = "^99.0.0";
  writeFileSync(join(invalidPlugin, "plugin.json"), JSON.stringify(invalidManifest));

  const failedInstall = await startApp(profile);
  app = failedInstall.app;
  let page = failedInstall.page;
  await app.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, "showOpenDialog", { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) });
  }, invalidPlugin);
  await openSettings(page, "Плагины");
  await page.getByRole("button", { name: "Установить из папки" }).click();
  await page.getByRole("button", { name: "Выбрать папку плагина" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "неподдерживаемая версия API" })).toBeVisible();
  await app.close();
  app = undefined;
  rmSync(invalidPlugin, { recursive: true, force: true });

  const sessionRoot = join(profile, "fixture-sessions");
  const sessionDir = join(sessionRoot, "one-project");
  mkdirSync(sessionDir, { recursive: true });
  writeFileSync(join(sessionDir, "fixture.jsonl"), [
    JSON.stringify({ type: "session", id: "fixture-session-1", cwd: "/fictional/project", title: "Example", startedAt: "2026-12-01T10:00:00.000Z" }),
    JSON.stringify({ type: "message", id: "fixture-message-1", role: "user", text: "How do fictional JSON sessions work?", timestamp: "2026-12-01T10:01:00.000Z" }),
  ].join("\n") + "\n");

  const installed = await startApp(profile);
  app = installed.app;
  page = installed.page;
  page.on("pageerror", (error) => console.error("external plugin pageerror:", error));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("external plugin console:", message.text());
  });
  await app.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, "showOpenDialog", { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) });
  }, examplePlugin);
  await openSettings(page, "Плагины");
  await page.getByRole("button", { name: "Установить из папки" }).click();
  await page.getByRole("button", { name: "Выбрать папку плагина" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Пример: JSON-сессии", level: 3 })).toBeVisible();
  await expect(page.getByText(/Читает выбранную пользователем папку/)).toBeVisible();
  await page.getByRole("button", { name: "Установить и доверять" }).click();
  await expect(page.getByRole("link", { name: "Статистика JSON" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Статистика JSON" }).click();
  await expect(page.getByRole("heading", { name: "Статистика JSON-сессий" })).toBeVisible();
  await page.getByRole("button", { name: "Обновить" }).click();

  upgradePlugin = mkdtempSync(join(tmpdir(), "sb-plugin-upgrade-"));
  cpSync(examplePlugin, upgradePlugin, { recursive: true });
  const updatedManifest = JSON.parse(readFileSync(join(upgradePlugin, "plugin.json"), "utf8")) as { version: string };
  updatedManifest.version = "1.0.1";
  writeFileSync(join(upgradePlugin, "plugin.json"), JSON.stringify(updatedManifest));
  const backendPath = join(upgradePlugin, "backend.js");
  writeFileSync(backendPath, readFileSync(backendPath, "utf8").replace('version: "1.0.0"', 'version: "1.0.1"'));
  const uiPath = join(upgradePlugin, "ui.js");
  writeFileSync(uiPath, readFileSync(uiPath, "utf8")
    .replace('navLabel: "Статистика JSON"', 'navLabel: "Статистика JSON 2"')
    .replace('"Статистика JSON-сессий"', '"Обновлённая статистика JSON-сессий"'));
  await app.evaluate(({ dialog }, folder) => {
    Object.defineProperty(dialog, "showOpenDialog", { configurable: true, value: async () => ({ canceled: false, filePaths: [folder] }) });
  }, upgradePlugin);
  await openSettings(page, "Плагины");
  await page.getByRole("button", { name: "Установить из папки" }).click();
  await page.getByRole("button", { name: "Выбрать папку плагина" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Пример: JSON-сессии", level: 3 })).toBeVisible();
  await page.getByRole("button", { name: "Установить и доверять" }).click();
  await expect(page.getByRole("link", { name: "Статистика JSON 2" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: "Статистика JSON 2" }).click();
  await expect(page.getByRole("heading", { name: "Обновлённая статистика JSON-сессий" })).toBeVisible();

  await openSettings(page, "Источники");
  const source = page.getByRole("region", { name: "Источники" }).locator("li").filter({ hasText: "JSON-сессии" }).first();
  await source.getByText("Указать другую папку", { exact: true }).click();
  await source.getByLabel("Путь к каталогу").fill(sessionRoot);
  await source.getByRole("button", { name: "Применить путь" }).click();
  await menuLink(page, "Проекты").click();
  const project = page.locator("li").filter({ hasText: "/fictional/project" }).first();
  const projectCheckbox = project.getByRole("checkbox", { name: "project" });
  await projectCheckbox.click();
  await expect(projectCheckbox).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
  await openSettings(page, "Источники");
  await source.getByRole("button", { name: "Синхронизировать источник" }).click();
  await expect(source.getByText(/Последняя успешная синхронизация:/)).not.toContainText("ещё не было", { timeout: 15_000 });
  await menuLink(page, "Поиск").click();
  await search(page, "fictional JSON sessions");
  await expect(resultOf(page, "Сообщение", "How do fictional JSON sessions work?")).toBeVisible({ timeout: 15_000 });

  const mainPid = app!.process().pid!;
  await expect.poll(() => hostPids(mainPid)).toHaveLength(1);
  const hostPid = hostPids(mainPid)[0]!;
  process.kill(hostPid, "SIGKILL");
  await expect(page.getByRole("alertdialog").getByText("Ядро остановилось")).toBeVisible();
  await page.getByRole("button", { name: "Перезапустить без сторонних плагинов" }).click();
  await expect(page.getByRole("status").filter({ hasText: "без сторонних плагинов" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("link", { name: "Статистика JSON" })).toHaveCount(0);
  await page.getByRole("button", { name: "Вернуться к обычному режиму" }).click();
  await expect(page.getByRole("link", { name: "Статистика JSON" })).toBeVisible({ timeout: 15_000 });

  await openSettings(page, "Плагины");
  const plugin = page.locator("li").filter({ hasText: "Пример: JSON-сессии" });
  await plugin.getByRole("button", { name: "Отключить: Пример: JSON-сессии" }).click();
  await expect(page.getByRole("link", { name: "Статистика JSON" })).toHaveCount(0);
  await plugin.getByRole("button", { name: "Удалить: Пример: JSON-сессии" }).click();
  await page.getByRole("button", { name: "Удалить", exact: true }).last().click();
  await expect(plugin).toHaveCount(0);
  await page.getByRole("button", { name: "Установить из папки" }).click();
  await page.getByRole("button", { name: "Выбрать папку плагина" }).click();
  await page.getByRole("button", { name: "Установить и доверять" }).click();
  await expect(page.getByRole("link", { name: "Статистика JSON" })).toBeVisible({ timeout: 15_000 });
});
