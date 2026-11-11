import { expect, test, type Locator, type Page } from "@playwright/test";

// SPEC §12.3 walked through in the browser. Steps 6-10 are appended to this same test later.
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
});
