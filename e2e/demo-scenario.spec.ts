import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";

// SPEC §12.3 walked through in the browser, steps 1-10 (and 9b, the sounds switch) in one test: each step builds on the state the previous one left.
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

// The period select of one project row (its name is «Период: {name}», the same for both rows of atlas-api).
function periodOf(page: Page, name: string, source = ""): Locator {
  return page.getByRole("listitem").filter({ hasText: name }).filter({ hasText: source }).getByRole("combobox", { name: `Период: ${name}` });
}

// The search form is the global one in the title bar: the text goes in, Enter runs the search.
async function search(page: Page, query: string): Promise<void> {
  // Wait for the Search screen to commit first: Enter pressed while a nav-link transition is still pending
  // can lose its query to that older navigation. A user sees the screen before typing, so this matches real use.
  await expect(page.getByRole("heading", { level: 1, name: "Поиск" })).toBeVisible();
  const form = page.getByRole("search", { name: "Поиск по знаниям" });
  await form.getByLabel("Запрос").fill(query);
  await form.getByLabel("Запрос").press("Enter");
}

// Settings is one entry of the main menu; its sections are links in «Разделы настроек».
// «Настройки» redirects to /settings/sources; the section is clicked only after that redirect has landed.
async function openSettings(page: Page, section: string): Promise<void> {
  await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Настройки" }).click();
  await expect(page).toHaveURL(/\/settings\/sources$/);
  const link = page.getByRole("navigation", { name: "Разделы настроек" }).getByRole("link", { name: section, exact: true });
  await link.click();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expectNoWindowScroll(page);
}

// The window never scrolls: each screen scrolls inside its own panel. Hidden row text used to extend the
// document, so a long list let the whole window scroll into empty background.
async function expectNoWindowScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.scrollingElement!;
    return { y: root.scrollHeight - innerHeight, x: root.scrollWidth - innerWidth };
  });
  expect(overflow).toEqual({ y: 0, x: 0 });
}

// The demo panel starts collapsed; its buttons are only in the accessibility tree once it is expanded.
async function openDemo(page: Page): Promise<void> {
  const expand = page.getByRole("button", { name: "Развернуть демо-панель" });
  const collapse = page.getByRole("button", { name: "Свернуть демо-панель" });
  await expect(expand.or(collapse)).toBeVisible();
  if (await expand.isVisible()) await expand.click();
}

// A stage is done when the Status screen shows nothing queued or running in it.
// Stage table («По этапам»): in each stage row the «Ждут» and «Выполняются» cells (the first two) must read 0.
async function waitForStagesIdle(page: Page, stages: string[]): Promise<void> {
  await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Обработка" }).click();
  const table = page.getByRole("table");
  for (const stage of stages) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: stage, exact: true }) });
    for (const column of [0, 1]) {
      // Real work can take longer than the default 5 s on a loaded machine.
      await expect(row.getByRole("cell").nth(column)).toHaveText("0", { timeout: 30_000 });
    }
  }
}

test("demo scenario 12.3", async ({ page }) => {
  // Sounds are best effort: no console error may come from the audio (no device, no AudioContext, decode).
  const audioErrors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error" && /audio|sound|wav/i.test(m.text())) audioErrors.push(m.text());
  });
  page.on("pageerror", (e) => {
    if (/audio|sound|wav/i.test(e.message)) audioErrors.push(e.message);
  });

  await test.step("1. first run: recommendations shown, nothing selected", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole("heading", { level: 1, name: "Какие проекты запомнить?" })).toBeVisible();
    await expectNoWindowScroll(page);
    const rows = [row(page, "atlas-api", CODEX), row(page, "atlas-api", CLAUDE), row(page, "pixel-notes"), row(page, "infra-scripts")];
    for (const r of rows) {
      await expect(r).toBeVisible();
      await expect(r).not.toBeChecked();
    }
    await expect(page.getByText("Недавняя активность:")).toHaveCount(rows.length);
    await expect(page.getByRole("button", { name: "Дальше" })).toBeDisabled();
  });

  await test.step("2. keyboard: select atlas-api, pick «Дата и сессии…» and a start date on it, then pixel-notes", async () => {
    const atlas = row(page, "atlas-api", CODEX);
    const pixel = row(page, "pixel-notes");
    const infra = row(page, "infra-scripts");

    await tabTo(page, atlas);
    await page.keyboard.press("Space");
    await expect(atlas).toBeChecked();

    // Enter opens the period list on «Вся история»; ArrowDown steps to «Дата и сессии…», Enter picks it.
    await tabTo(page, periodOf(page, "atlas-api", CODEX));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("option", { name: "Вся история" })).toBeFocused();
    for (const option of ["Последний месяц", "Последние 3 месяца", "Дата и сессии…"]) {
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("option", { name: option, exact: true })).toBeFocused();
    }
    await page.keyboard.press("Enter");
    await expect(periodOf(page, "atlas-api", CODEX)).toHaveText("Дата и сессии…");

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

    await tabTo(page, pixel);
    await page.keyboard.press("Space");
    await expect(pixel).toBeChecked();
    await expect(infra).not.toBeChecked();

    await tabTo(page, page.getByRole("button", { name: "Дальше" }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Составлять карточки?" })).toBeVisible();
  });

  await test.step("3. import without a model; source message found; selection survives reload", async () => {
    // «Пока без модели» is the default choice, so the import needs no provider.
    await expect(page.getByRole("radio", { name: /^Пока без модели/ })).toBeChecked();
    await tabTo(page, page.getByRole("button", { name: "Начать импорт" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByText(/Последний успешный импорт: (?!ещё не было)/)).toBeVisible();
    // AI jobs stay queued without a model (provider_not_configured), so only the collect stage must finish.
    await waitForStagesIdle(page, ["Сбор"]);

    await page.getByRole("link", { name: "Поиск", exact: true }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Сообщение" }).first()).toContainText("ERR_CONNECTION_REFUSED");
    await expectNoWindowScroll(page);

    await page.getByRole("link", { name: "Проекты", exact: true }).click();
    await page.reload();
    await expect(row(page, "atlas-api", CODEX)).toBeChecked();
    await expect(row(page, "pixel-notes")).toBeChecked();
    await expect(row(page, "infra-scripts")).not.toBeChecked();
    await expectNoWindowScroll(page);
  });

  await test.step("4. demo model: card appears with AI badge; atom evidence shows the source message", async () => {
    await openSettings(page, "Модель");
    await expect(page.getByLabel("Базовый URL")).not.toHaveValue("");
    await page.getByLabel("API-ключ").fill("demo-key");
    await page.getByRole("button", { name: "Сохранить настройки" }).click();
    await page.getByRole("button", { name: "Понимаю, сохранить" }).click();
    await expect(page.getByText("Настроена", { exact: true })).toBeVisible();

    await waitForStagesIdle(page, ["AI-обработка"]);

    await page.getByRole("link", { name: "Поиск", exact: true }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    const card = page.getByRole("listitem").filter({ hasText: "Карточка" }).filter({ has: page.getByText("AI", { exact: true }) });
    await expect(card).toHaveCount(1);
    await card.getByRole("link").click();

    // Atoms are listed in no fixed order, so the atom is found by its text.
    const problem = page.getByRole("listitem").filter({ hasText: "Фронт получает ERR_CONNECTION_REFUSED" });
    await problem.getByRole("button", { name: /^Источник/ }).first().click();
    const excerpt = page.getByRole("region", { name: "Контекст источника" });
    await expect(excerpt).toBeVisible();
    await expect(excerpt.locator('[aria-current="true"]')).toContainText("ERR_CONNECTION_REFUSED");
  });

  await test.step("5. demo: new messages and a new project; the new project is not connected", async () => {
    await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Обработка" }).click();
    await openDemo(page);
    await page.getByRole("button", { name: "Добавить новые сообщения (демо)" }).click();
    await page.getByRole("button", { name: "Появился новый проект (демо)" }).click();
    await page.getByRole("button", { name: "Синхронизировать сейчас" }).click();
    await waitForStagesIdle(page, ["Сбор", "AI-обработка"]);
    await expectNoWindowScroll(page);

    await page.getByRole("link", { name: "Проекты", exact: true }).click();
    const recommended = page.getByRole("region", { name: "Рекомендуемые" });
    const billing = recommended.getByRole("listitem").filter({ hasText: "billing-sandbox" });
    await expect(billing).toContainText("Новый");
    await expect(billing.getByRole("checkbox")).not.toBeChecked();
    // Small window: the list must overflow its own panel, not the document.
    await page.setViewportSize({ width: 1024, height: 300 });
    await expectNoWindowScroll(page);
    await page.setViewportSize({ width: 1024, height: 700 });

    await page.getByRole("link", { name: "Поиск", exact: true }).click();
    await search(page, "биллинга");
    await expect(page.getByText("Совпадений не найдено")).toBeVisible();
  });

  await test.step("6. provider error: auth_failed in the status; key restored; retry clears the errors", async () => {
    const attention = page.getByRole("region", { name: "Требует внимания" });
    await openDemo(page);
    await page.getByRole("switch", { name: "Ошибка ключа (демо)" }).click();
    await page.getByRole("button", { name: "Добавить новые сообщения (демо)" }).click();
    await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Обработка" }).click();
    await page.getByRole("button", { name: "Синхронизировать сейчас" }).click();
    // Failed jobs are grouped by code in the attention box; the code is shown as its own text.
    await expect(attention.getByText("auth_failed", { exact: true })).toBeVisible();

    // Import and search keep working while the provider fails.
    await page.getByRole("link", { name: "Поиск", exact: true }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();

    await page.getByRole("switch", { name: "Ошибка ключа (демо)" }).click();
    await openSettings(page, "Модель");
    await page.getByLabel("API-ключ").fill("demo-key");
    // The transmission warning was accepted in step 4, so the save goes straight through.
    await page.getByRole("button", { name: "Сохранить настройки" }).click();
    await expect(page.getByText("Настроена", { exact: true })).toBeVisible();

    await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Обработка" }).click();
    await page.getByRole("button", { name: "Повторить ошибочные" }).click();
    // No failed job is left: the attention box is gone and the AI row's «С ошибкой» cell reads 0.
    await expect(attention).toHaveCount(0);
    const aiRow = page.getByRole("table").getByRole("row").filter({ has: page.getByRole("rowheader", { name: "AI-обработка", exact: true }) });
    await expect(aiRow.getByRole("cell").nth(3)).toHaveText("0");
  });

  await test.step("6b. overview: the first entry opens its record and the source with a quote", async () => {
    await page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name: "Обзор", exact: true }).click();
    // The feed has no region name: its list follows the «Последние записи» heading; an entry is a button named by its title.
    const feed = page.getByRole("heading", { name: "Последние записи", exact: true }).locator("xpath=following::ol[1]");
    const entry = feed.getByRole("listitem").first().getByRole("button").first();
    await expect(entry).toBeVisible({ timeout: 15000 });
    const title = await entry.getAttribute("aria-label");
    expect(title).toBeTruthy();
    await entry.click();
    await expect(page.getByRole("heading", { level: 2, name: title!, exact: true })).toBeVisible();
    const source = page.getByRole("region", { name: "Контекст источника" });
    await expect(source).toBeVisible();
    await expect(source.getByText(/^Цитируемое сообщение/)).toBeVisible();
  });

  await test.step("7. keyboard: disable the dashboard; base screens and search still work", async () => {
    await openSettings(page, "Плагины");
    const dashboard = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Обзор", exact: true }) });
    const disable = dashboard.getByRole("button", { name: "Отключить: Обзор" });
    await tabTo(page, disable, 80);
    await page.keyboard.press("Enter");
    await expect(dashboard).toContainText("Отключён");
    await expect(page.getByRole("link", { name: "Обзор", exact: true })).toHaveCount(0);

    await tabTo(page, page.getByRole("link", { name: "Поиск", exact: true }), 80);
    await page.keyboard.press("Enter");
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();
  });

  await test.step("8. install the example UI plugin; the incompatible example is refused", async () => {
    await openSettings(page, "Плагины");
    await page.getByRole("button", { name: "Установить из папки (Демо)" }).click();
    await page.getByRole("button", { name: "Пример: JSON-сессии" }).click();
    const install = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(install.getByText("Плагин — доверенный код без изоляции", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Установить", exact: true }).click();
    await expect(page.getByText("Плагин установлен (демо)")).toBeVisible();

    await page.getByRole("link", { name: "Статистика" }).click();
    await expect(page.locator("dt", { hasText: "Проекты" }).locator("xpath=following-sibling::dd[1]")).toHaveText(/^[1-9]\d*$/);
    await expect(page.locator("dt", { hasText: "Карточки" }).locator("xpath=following-sibling::dd[1]")).toHaveText(/^[1-9]\d*$/);

    await openSettings(page, "Плагины");
    await page.getByRole("button", { name: "Установить из папки (Демо)" }).click();
    await page.getByRole("button", { name: "Пример: несовместимый плагин" }).click();
    await expect(page.getByText(/^Несовместим:/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Установить", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("link", { name: "Статистика" })).toBeVisible();
  });

  await test.step("9. MCP sandbox: search returns a bounded response with provenance", async () => {
    await openSettings(page, "Подключение агентов");
    await expect(page.getByRole("combobox", { name: "Инструмент" })).toHaveText("search");
    await page.getByLabel("Текст запроса").fill("ERR_CONNECTION_REFUSED");
    await page.getByRole("button", { name: "Выполнить (Демо)" }).click();
    const response = page.locator("pre", { hasText: '"schemaVersion": 1' });
    await expect(response).toContainText('"provenance"');
  });

  await test.step("9b. settings: the sounds switch is on by default, off survives a reload", async () => {
    await openSettings(page, "Приложение");
    const sounds = page.getByRole("switch", { name: "Звуки интерфейса" });
    await expect(sounds).toBeChecked();
    await sounds.click();
    await expect(sounds).not.toBeChecked();
    await page.reload();
    await expect(page.getByRole("switch", { name: "Звуки интерфейса" })).not.toBeChecked();
    // Back on, so the rest of the scenario runs with the default.
    await page.getByRole("switch", { name: "Звуки интерфейса" }).click();
    await expect(page.getByRole("switch", { name: "Звуки интерфейса" })).toBeChecked();
  });

  await test.step("10. data: backup, restore from the file, safety backup, reset to first run", async () => {
    await openSettings(page, "Данные и копии");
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

    await page.getByRole("link", { name: "Поиск", exact: true }).click();
    await search(page, "ERR_CONNECTION_REFUSED");
    await expect(page.getByRole("status").filter({ hasText: /^Найдено: [1-9]/ })).toBeVisible();

    await openSettings(page, "Данные и копии");
    await page.getByRole("region", { name: "Демо-данные" }).getByRole("button", { name: "Сбросить демо" }).click();
    await page.getByRole("button", { name: "Сбросить", exact: true }).click();
    await expect(page).toHaveURL(/\/welcome$/);
    await page.reload();
    await expect(page).toHaveURL(/\/welcome$/);
  });
  expect(audioErrors).toEqual([]);
});

// The real Web Locks path, not a fake LockManager: a second tab stays locked out until the first one closes.
test("second tab is locked out of the core", async ({ context, page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole("button", { name: "Дальше" })).toBeVisible();

  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("heading", { name: "Демо уже открыто в другой вкладке" })).toBeVisible();

  await page.close();
  await second.reload();
  await expect(second).toHaveURL(/\/welcome$/);
  await expect(second.getByRole("heading", { name: "Демо уже открыто в другой вкладке" })).toHaveCount(0);
  await expect(second.getByRole("button", { name: "Дальше" })).toBeVisible();
});

// A plain check of the stylesheet, not of the page: the headless browser hides scrollbars (--hide-scrollbars), so a
// measured bar width reads 0 there. These rules keep the bar thin and clear of the panels' rounded corners.
test("scrollbar styles: thin bar, inset at the ends, gutter reserved on panels", () => {
  const css = readFileSync(fileURLToPath(new URL("../packages/ui/src/styles.css", import.meta.url)), "utf8");
  expect(css).toMatch(/::-webkit-scrollbar \{\s*width: 10px;\s*height: 10px;/);
  expect(css).toMatch(/::-webkit-scrollbar-button \{\s*display: none;/);
  expect(css).toMatch(/\.panel::-webkit-scrollbar-track:vertical,\s*\.panel-read::-webkit-scrollbar-track:vertical \{\s*margin: 14px 0;/);
  expect(css).toMatch(/@utility panel \{[^}]*scrollbar-gutter: stable;/);
  expect(css).toMatch(/@utility panel-read \{[^}]*scrollbar-gutter: stable;/);
  // Standard properties are for engines without the pseudo-elements only, and not in forced colours.
  const firefox = css.indexOf("@supports not selector(::-webkit-scrollbar)");
  expect(firefox).toBeGreaterThan(-1);
  expect(css.indexOf("scrollbar-width: thin")).toBeGreaterThan(firefox);
  // The thumb keeps its 2px transparent border only with background-color: the shorthand resets background-clip.
  expect(css).not.toMatch(/::-webkit-scrollbar-thumb[^{]*\{\s*background:/);
  expect(css).toMatch(/::-webkit-scrollbar-thumb \{\s*\/\*[^*]*\*\/\s*background-color: color-mix/);
});
