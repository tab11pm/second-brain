import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { openDatabase } from "../apps/core-host/src/storage/migrations";
import { makeProfile, menuLink, openSettings, startApp } from "./electron-app";

let app: ElectronApplication | undefined;
let profile: string | undefined;

function dbPath(profileDir: string): string {
  return join(profileDir, "second-brain-dev", "data", "second-brain.db");
}

function prepareProject(profileDir: string): void {
  const db = openDatabase(dbPath(profileDir));
  db.prepare("INSERT INTO projects (id, data) VALUES (?, ?)").run(
    "e2e-project",
    JSON.stringify({
      id: "e2e-project",
      displayName: "E2E project",
      canonicalPath: "/tmp/e2e-project",
      mappings: [{ sourceId: "e2e-source", projectPath: "/tmp/e2e-project" }],
      selected: false,
      importFrom: null,
      exclusions: [],
      recommendation: null,
      isNew: true,
      createdAt: new Date(0).toISOString(),
    }),
  );
  db.close();
}

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("provider settings and UI-completed onboarding survive a full restart", async () => {
  profile = makeProfile();
  prepareProject(profile);
  let started = await startApp(profile, undefined, { onboarded: false });
  app = started.app;
  const page = started.page;
  await expect(page.getByRole("heading", { level: 1, name: "Какие проекты запомнить?" })).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Дальше" }).click();
  // «Пока без модели» is the default choice on the second step.
  await page.getByRole("button", { name: "Начать импорт" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Обработка" })).toBeVisible();

  await openSettings(page, "Модель");
  await page.getByLabel("Базовый URL").fill("https://api.example.invalid/v1");
  await page.getByLabel("Модель", { exact: true }).fill("persisted-model");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await page.getByRole("button", { name: "Понимаю, сохранить" }).click();
  await menuLink(page, "Обработка").click();
  await openSettings(page, "Модель");
  await expect(page.getByLabel("Базовый URL")).toHaveValue("https://api.example.invalid/v1");

  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath("userData"));
  expect(userData).toBe(join(profile, "second-brain-dev"));
  const dataDir = join(userData, "data");
  expect(statSync(dataDir).mode & 0o777).toBe(0o700);
  expect(join(dataDir, "second-brain.db")).toBe(dbPath(profile));
  await app.close();
  app = undefined;

  started = await startApp(profile, undefined, { onboarded: false });
  app = started.app;
  await expect(started.page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  await openSettings(started.page, "Модель");
  await expect(started.page.getByLabel("Базовый URL")).toHaveValue("https://api.example.invalid/v1");
  await expect(started.page.getByLabel("Модель", { exact: true })).toHaveValue("persisted-model");
});

test("corrupt and newer database files stay byte-for-byte unchanged", async () => {
  profile = makeProfile();
  const path = dbPath(profile);
  mkdirSync(join(profile, "second-brain-dev", "data"), { recursive: true });
  const corrupt = Buffer.from("not a sqlite database\n");
  writeFileSync(path, corrupt);
  let started = await startApp(profile, undefined, { onboarded: false });
  app = started.app;
  await expect(started.page.getByRole("alertdialog").getByText(/Файл базы повреждён/)).toBeVisible();
  await app.close();
  app = undefined;
  expect(readFileSync(path)).toEqual(corrupt);

  rmSync(path);
  const db = openDatabase(path);
  db.exec("PRAGMA user_version=999");
  db.close();
  const newer = readFileSync(path);
  started = await startApp(profile, undefined, { onboarded: false });
  app = started.app;
  await expect(started.page.getByRole("alertdialog").getByText(/создана более новой версией/)).toBeVisible();
  await app.close();
  app = undefined;
  expect(readFileSync(path)).toEqual(newer);
});
