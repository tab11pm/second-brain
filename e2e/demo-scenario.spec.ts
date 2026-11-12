import { expect, test, type Locator, type Page } from "@playwright/test";

// SPEC §12.3 walked through in the browser, steps 1-10 in one test: each step builds on the state the previous one left.
// atlas-api is in both sources: until an explicit merge (PRJ-03) it is one row per source.
const CODEX = "Codex (демо)";
const CLAUDE = "Claude Code (демо)";

// Instant demo speed; a key is set only when absent, so a reload keeps flags a step changed.
const DEMO_FLAGS = JSON.stringify({ keyError: false, offline: false, parserError: false, speed: 0 });

test.beforeEach(async ({ context }) => {
  await context.addInitScript((flags: string) => {
    try {
      if (localStorage.getItem("sb-demo-flags") === null) localStorage.setItem("sb-demo-flags", flags);
    } catch {
      // Blocked storage: the app falls back to its own defaults.
    }
  }, DEMO_FLAGS);
});

// Moves focus with Tab until the target has it; the final assertion names the control if it is unreachable.
async function tabTo(page: Page, target: Locator, maxPresses = 40): Promise<void> {
  for (let i = 0; i < maxPresses; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

// The checkbox of one project row; the source line tells apart the two rows of a project seen by two sources.
function row(page: Page, name: string, source = ""): Locator {
  return page.getByRole("listitem").filter({ hasText: name }).filter({ hasText: source }).getByRole("checkbox", { name, exact: true });
}

async function search(page: Page, query: string): Promise<void> {
  const form = page.getByRole("search", { name: "Поиск по знаниям" });
  await form.getByLabel("Запрос").fill(query);
  await form.getByRole("button", { name: "Найти" }).click();
}

// A stage is done when the Status screen shows nothing queued or running in it.
async function waitForStagesIdle(page: Page, stages: string[]): Promise<void> {
  await page.getByRole("link", { name: "Состояние" }).click();
  for (const stage of stages) {
    const region = page.getByRole("region", { name: stage });
    for (const state of ["Ожидают", "Выполняются"]) {
      const count = region.locator("div").filter({ has: page.getByText(state, { exact: true }) }).locator("dd");
      await expect(count).toHaveText("0");
    }
  }
}

test("demo scenario 12.3", async ({ page }) => {
  await test.step("1. first run: recommendations shown, nothing selected", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/welcome$/);
    await page.getByRole("button", { name: "Далее" }).click();
    const rows = [row(page, "atlas-api", CODEX), row(page, "atlas-api", CLAUDE), row(page, "pixel-notes"), row(page, "infra-scripts")];
    for (const r of rows) {
      await expect(r).toBeVisible();
      await expect(r).not.toBeChecked();
    }
    await expect(page.getByText("Недавняя активность:")).toHaveCount(rows.length);
  });

  await test.step("2. keyboard: select atlas-api and pixel-notes, start date on atlas-api", async () => {
    const atlas = row(page, "atlas-api", CODEX);
    const pixel = row(page, "pixel-notes");
    const infra = row(page, "infra-scripts");

    await tabTo(page, atlas);
    await page.keyboard.press("Space");
    await expect(atlas).toBeChecked();
    await tabTo(page, pixel);
    await page.keyboard.press("Space");
    await expect(pixel).toBeChecked();
    await expect(infra).not.toBeChecked();

    await tabTo(page, page.getByRole("button", { name: "Далее" }));
    await page.keyboard.press("Enter");

    // ERR_CONNECTION_REFUSED is in a session dated 2026-11-09, so 2026-11-01 keeps it.
    const atlasPeriod = page.getByRole("group", { name: "atlas-api" });
    const fromDate = atlasPeriod.getByRole("radio", { name: "С даты" });
    // A radio group is one Tab stop: Tab reaches the checked choice and the arrow key moves to the next one.
    await tabTo(page, atlasPeriod.getByRole("radio", { name: "Вся история" }));
    await page.keyboard.press("ArrowDown");
    await expect(fromDate).toBeChecked();
    await expect(fromDate).toBeFocused();
    await atlasPeriod.getByLabel("Дата начала").fill("2026-11-01");
    await expect(atlasPeriod.getByLabel("Дата начала")).toHaveValue("2026-11-01");

    await tabTo(page, page.getByRole("button", { name: "Далее" }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Продолжить без модели" })).toBeVisible();
  });

  await test.step("3. import without a model; source message found; selection survives reload", async () => {
    await page.getByRole("button", { name: "Продолжить без модели" }).click();
    const start = page.getByRole("button", { name: "Начать импорт" });
    await tabTo(page, start);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByText(/Последний успешный импорт: (?!ещё не было)/)).toBeVisible();
    // AI jobs stay queued without a model (provider_not_configured), so only the collect stage must finish.
    await waitForStagesIdle(page, ["Сбор"]);

    await page.getByRole("link", { name: "Поиск" }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Сообщение" }).first()).toContainText("ERR_CONNECTION_REFUSED");

    await page.getByRole("link", { name: "Проекты и источники" }).click();
    await page.reload();
    await expect(row(page, "atlas-api", CODEX)).toBeChecked();
    await expect(row(page, "pixel-notes")).toBeChecked();
    await expect(row(page, "infra-scripts")).not.toBeChecked();
  });

  await test.step("4. demo model: card appears with AI badge; atom evidence shows the source message", async () => {
    await page.getByRole("link", { name: "Модель" }).click();
    await expect(page.getByLabel("Базовый URL")).not.toHaveValue("");
    await page.getByLabel("API-ключ").fill("demo-key");
    await page.getByRole("button", { name: "Сохранить настройки" }).click();
    await page.getByRole("button", { name: "Понимаю, сохранить" }).click();
    await expect(page.getByText("Настроена", { exact: true })).toBeVisible();

    await waitForStagesIdle(page, ["AI-обработка"]);

    await page.getByRole("link", { name: "Поиск" }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    const card = page.getByRole("listitem").filter({ hasText: "Карточка" }).filter({ has: page.getByText("AI", { exact: true }) });
    await expect(card).toHaveCount(1);
    await card.getByRole("link").click();

    // Atoms are listed in no fixed order, so the atom is found by its text.
    const problem = page.getByRole("listitem").filter({ hasText: "Фронт получает ERR_CONNECTION_REFUSED" });
    await problem.getByRole("button", { name: /Источник:/ }).first().click();
    const excerpt = page.getByRole("region", { name: "Контекст источника" });
    await expect(excerpt).toBeVisible();
    await expect(excerpt.locator('[aria-current="true"]')).toContainText("ERR_CONNECTION_REFUSED");
  });

  await test.step("5. demo: new messages and a new project; the new project is not connected", async () => {
    await page.getByRole("link", { name: "Состояние" }).click();
    await page.getByRole("button", { name: "Добавить новые сообщения (демо)" }).click();
    await page.getByRole("button", { name: "Появился новый проект (демо)" }).click();
    await page.getByRole("button", { name: "Синхронизировать сейчас" }).click();
    await waitForStagesIdle(page, ["Сбор", "AI-обработка"]);

    await page.getByRole("link", { name: "Проекты и источники" }).click();
    const recommended = page.getByRole("region", { name: "Рекомендуемые" });
    const billing = recommended.getByRole("listitem").filter({ hasText: "billing-sandbox" });
    await expect(billing).toContainText("Новый");
    await expect(billing.getByRole("checkbox")).not.toBeChecked();

    await page.getByRole("link", { name: "Поиск" }).click();
    await search(page, "биллинга");
    await expect(page.getByText("Совпадений не найдено")).toBeVisible();
  });

  await test.step("6. provider error: auth_failed in the status; key restored; retry clears the errors", async () => {
    const errors = page.getByRole("region", { name: "Последние ошибки" });
    await page.getByRole("switch", { name: "Ошибка ключа (демо)" }).click();
    await page.getByRole("button", { name: "Добавить новые сообщения (демо)" }).click();
    await page.getByRole("link", { name: "Состояние" }).click();
    await page.getByRole("button", { name: "Синхронизировать сейчас" }).click();
    // Each error is a row of the card; its value ends with the code.
    await expect(errors.locator("dd").filter({ hasText: "auth_failed" })).toBeVisible();

    // Import and search keep working while the provider fails.
    await page.getByRole("link", { name: "Поиск" }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();

    await page.getByRole("switch", { name: "Ошибка ключа (демо)" }).click();
    await page.getByRole("link", { name: "Модель" }).click();
    await page.getByLabel("API-ключ").fill("demo-key");
    // The transmission warning was accepted in step 4, so the save goes straight through.
    await page.getByRole("button", { name: "Сохранить настройки" }).click();
    await expect(page.getByText("Настроена", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: "Состояние" }).click();
    await page.getByRole("button", { name: "Повторить ошибочные" }).click();
    await expect(errors.getByText("Ошибок нет")).toBeVisible();
  });

  await test.step("7. keyboard: disable the dashboard; base screens and search still work", async () => {
    await page.getByRole("link", { name: "Плагины" }).click();
    const dashboard = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Обзор", exact: true }) });
    const disable = dashboard.getByRole("button", { name: "Отключить: Обзор" });
    await tabTo(page, disable, 80);
    await page.keyboard.press("Enter");
    await expect(dashboard).toContainText("Отключён");
    await expect(page.getByRole("link", { name: "Обзор", exact: true })).toHaveCount(0);

    await tabTo(page, page.getByRole("link", { name: "Поиск" }), 80);
    await page.keyboard.press("Enter");
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();
  });

  await test.step("8. install the example UI plugin; the incompatible example is refused", async () => {
    await page.getByRole("link", { name: "Плагины" }).click();
    await page.getByRole("button", { name: "Установить из папки (Демо)" }).click();
    await page.getByRole("button", { name: "Пример: JSON-сессии" }).click();
    await expect(page.getByText("Плагин — доверенный код без изоляции", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Установить", exact: true }).click();
    await expect(page.getByText("Плагин установлен (демо)")).toBeVisible();

    await page.getByRole("link", { name: "Статистика" }).click();
    await expect(page.locator("dt", { hasText: "Проекты" }).locator("xpath=following-sibling::dd[1]")).toHaveText(/^[1-9]\d*$/);
    await expect(page.locator("dt", { hasText: "Карточки" }).locator("xpath=following-sibling::dd[1]")).toHaveText(/^[1-9]\d*$/);

    await page.getByRole("link", { name: "Плагины" }).click();
    await page.getByRole("button", { name: "Установить из папки (Демо)" }).click();
    await page.getByRole("button", { name: "Пример: несовместимый плагин" }).click();
    await expect(page.getByText(/^Несовместим:/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Установить", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("link", { name: "Статистика" })).toBeVisible();
  });

  await test.step("9. MCP sandbox: search returns a bounded response with provenance", async () => {
    await page.getByRole("link", { name: "MCP" }).click();
    await expect(page.getByRole("combobox", { name: "Инструмент" })).toHaveText("search");
    await page.getByLabel("Текст запроса").fill("ERR_CONNECTION_REFUSED");
    await page.getByRole("button", { name: "Выполнить (Демо)" }).click();
    const response = page.locator("pre", { hasText: '"schemaVersion": 1' });
    await expect(response).toContainText('"provenance"');
  });

  await test.step("10. data: backup, restore from the file, safety backup, reset to first run", async () => {
    await page.getByRole("link", { name: "Данные" }).click();
    const backupReady = page.waitForEvent("download");
    await page.getByRole("button", { name: "Создать backup" }).click();
    const backup = await backupReady;
    const backupPath = test.info().outputPath("backup.json");
    await backup.saveAs(backupPath);

    await page.getByLabel("Восстановить из файла").setInputFiles(backupPath);
    const safetyBackupReady = page.waitForEvent("download");
    await page.getByRole("button", { name: "Заменить данные" }).click();
    await safetyBackupReady;
    await expect(page.getByRole("status").filter({ hasText: "Данные восстановлены" })).toContainText("Очередь на паузе");

    await page.getByRole("link", { name: "Поиск" }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();

    await page.getByRole("link", { name: "Данные" }).click();
    await page.getByRole("region", { name: "Демо-данные" }).getByRole("button", { name: "Сбросить демо" }).click();
    await page.getByRole("button", { name: "Сбросить", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome$/);
    await page.reload();
    await expect(page).toHaveURL(/\/welcome$/);
  });
});

// The real Web Locks path, not a fake LockManager: a second tab stays locked out until the first one closes.
test("second tab is locked out of the core", async ({ context, page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("button", { name: "Далее" })).toBeVisible();

  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("heading", { name: "Демо уже открыто в другой вкладке" })).toBeVisible();

  await page.close();
  await second.reload();
  await expect(second).toHaveURL(/\/welcome$/);
  await expect(second.getByRole("heading", { name: "Демо уже открыто в другой вкладке" })).toHaveCount(0);
  await expect(second.getByRole("button", { name: "Далее" })).toBeVisible();
});
