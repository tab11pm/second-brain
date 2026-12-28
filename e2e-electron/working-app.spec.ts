import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { makeProfile, menuLink, openSettings, resultOf, search, startApp } from "./electron-app";

let app: ElectronApplication | undefined;
let profile: string | undefined;
let server: ReturnType<typeof createServer> | undefined;

function jobsSettled(profileDir: string): boolean {
  const db = new DatabaseSync(join(profileDir, "second-brain-dev", "data", "second-brain.db"), { readOnly: true });
  try {
    const jobs = db.prepare("SELECT data FROM jobs").all() as { data: string }[];
    return jobs.every(({ data }) => ["succeeded", "failed", "cancelled"].includes((JSON.parse(data) as { state: string }).state));
  } finally { db.close(); }
}

test.afterEach(async () => {
  await app?.close().catch(() => {});
  app = undefined;
  await new Promise<void>((resolve) => server?.close(() => resolve()) ?? resolve());
  server = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
  profile = undefined;
});

test("fresh profile imports local sessions, builds searchable cards, retries provider failure, and persists", async () => {
  profile = makeProfile();
  const codexHome = join(profile, ".codex");
  const claudeHome = join(profile, ".claude");
  const sourceRoot = join(claudeHome, "projects");
  const sessionDir = join(sourceRoot, "-work-atlas-api");
  mkdirSync(sessionDir, { recursive: true });
  const sessionPath = join(sessionDir, "working-app.jsonl");
  const firstText = "The deployment uses a PostgreSQL connection pool for the atlas service. Test fixture key sk-e2e-source-secret-1234567890 must be masked.";
  const head = { type: "user", uuid: "user-1", sessionId: "working-app-session", cwd: "/work/atlas-api", timestamp: "2026-12-09T10:00:00.000Z", message: { content: firstText } };
  writeFileSync(sessionPath, `${JSON.stringify(head)}\n`);

  let completionCalls = 0;
  const providerPrompts: string[] = [];
  server = createServer((request, response) => {
    if (request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "local-test-model" }] }));
      return;
    }
    if (request.url !== "/v1/chat/completions") {
      response.writeHead(404).end();
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => { body += part; });
    request.on("end", () => {
      completionCalls += 1;
      const requestBody = JSON.parse(body) as { messages?: { content?: string }[] };
      const prompt = requestBody.messages?.find((message) => message.content?.includes("[m:"))?.content ?? "";
      providerPrompts.push(prompt);
      if (request.headers.authorization !== "Bearer test-key-secret-marker") {
        response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "missing test authorization" }));
        return;
      }
      if (completionCalls === 1) {
        response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "retry test" }));
        return;
      }
      const messageId = /\[m:([^\]]+)\]/.exec(prompt)?.[1];
      const output = {
        cards: [{
          title: "PostgreSQL connection pool",
          summary: "The atlas service uses a PostgreSQL connection pool for deployment.",
          keywords: ["PostgreSQL", "deployment"],
          searchQuestions: ["Which database connection pool does atlas use?"],
          atoms: [{ type: "fact", text: "The atlas service uses PostgreSQL connection pooling.", refs: messageId ? [`m:${messageId}`] : [] }],
        }],
      };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 120, completion_tokens: 36 } }));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;

  let started = await startApp(profile, undefined, { onboarded: false, env: { CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome } });
  app = started.app;
  const page = started.page;
  await expect(page.getByRole("heading", { level: 1, name: "Какие проекты запомнить?" })).toBeVisible();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Дальше" }).click();
  // «Пока без модели» is the default choice on the second step.
  await page.getByRole("button", { name: "Начать импорт" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Обработка" })).toBeVisible();

  await openSettings(page, "Источники");
  const source = page.getByRole("region", { name: "Источники" }).locator("li").filter({ hasText: "Claude Code" }).first();
  await source.getByText("Указать другую папку", { exact: true }).click();
  await source.getByLabel("Путь к каталогу").fill(sourceRoot);
  await source.getByRole("button", { name: "Применить путь" }).click();
  await menuLink(page, "Проекты").click();
  const project = page.locator("li").filter({ hasText: "/work/atlas-api" }).first();
  await project.getByRole("checkbox", { name: "atlas-api" }).check();

  await menuLink(page, "Поиск").click();
  await search(page, "PostgreSQL connection pool");
  await expect(page.getByRole("link", { name: /The deployment uses a PostgreSQL connection pool/ })).toBeVisible({ timeout: 15_000 });

  await openSettings(page, "Модель");
  // The form starts on Codex, where the URL and key fields are hidden: choose the API-key provider first.
  await page.getByRole("radio", { name: "API-ключ", exact: true }).check();
  await page.getByLabel("Базовый URL", { exact: true }).fill(`http://127.0.0.1:${port}/v1`);
  await page.getByLabel("Модель", { exact: true }).fill("local-test-model");
  await page.getByLabel("API-ключ", { exact: true }).and(page.locator("input[type=password]")).fill("test-key-secret-marker");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await page.getByRole("button", { name: "Понимаю, сохранить" }).click();

  await expect.poll(() => completionCalls, { timeout: 15_000 }).toBeGreaterThan(0);
  await menuLink(page, "Обработка").click();
  await expect(page.getByRole("region", { name: "Требует внимания" }).getByText("auth_failed", { exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Повторить ошибочные" }).click();
  await expect.poll(() => completionCalls, { timeout: 15_000 }).toBeGreaterThan(1);
  // The AI row's «Готово» cell counts finished cards: not 0 means the card jobs are done.
  const aiDone = page.getByRole("table").getByRole("row").filter({ has: page.getByRole("rowheader", { name: "AI-обработка", exact: true }) }).getByRole("cell").nth(2);
  await expect(aiDone).not.toHaveText("0", { timeout: 15_000 });

  await menuLink(page, "Поиск").click();
  await search(page, "PostgreSQL connection pool");
  // The AI row shows finished cards above, so the card exists: the search shows the message and the card.
  await expect(resultOf(page, "Сообщение", "PostgreSQL connection pool")).toBeVisible();
  // The fixture yields more than one card with this title, so the check is that at least one card is listed.
  await expect(resultOf(page, "Карточка", "PostgreSQL connection pool")).not.toHaveCount(0);

  const beforeUnchangedSync = completionCalls;
  await openSettings(page, "Источники");
  await source.getByRole("button", { name: "Синхронизировать источник" }).click();
  await expect(source.getByRole("button", { name: "Синхронизировать источник" })).toBeEnabled();
  await expect.poll(() => jobsSettled(profile!)).toBe(true);
  await page.waitForTimeout(1_500);
  expect(completionCalls).toBe(beforeUnchangedSync);
  const appendedText = " Резервный контур продолжает обслуживать русскоязычные запросы: Ёлка в логе.";
  const appendedRecord = `${JSON.stringify({ type: "assistant", uuid: "assistant-2", sessionId: "working-app-session", timestamp: "2026-12-09T10:01:00.000Z", message: { content: appendedText } })}\n`;
  const incompleteTail = appendedRecord.slice(0, -12);
  writeFileSync(sessionPath, incompleteTail, { flag: "a" });
  await source.getByRole("button", { name: "Синхронизировать источник" }).click();
  await expect(source.getByRole("button", { name: "Синхронизировать источник" })).toBeEnabled();
  await expect.poll(() => jobsSettled(profile!)).toBe(true);
  await page.waitForTimeout(1_500);
  expect(completionCalls).toBe(beforeUnchangedSync);
  writeFileSync(sessionPath, appendedRecord.slice(incompleteTail.length), { flag: "a" });
  await source.getByRole("button", { name: "Синхронизировать источник" }).click();
  await expect.poll(() => completionCalls, { timeout: 15_000 }).toBeGreaterThan(beforeUnchangedSync);
  expect(providerPrompts.join("\n")).not.toContain("test-key-secret-marker");
  expect(providerPrompts.join("\n")).not.toContain("sk-e2e-source-secret-1234567890");
  expect(providerPrompts.join("\n")).toContain("[MASKED:api_key]");
  await menuLink(page, "Поиск").click();
  await search(page, "Ёлка");
  await expect(page.getByRole("link", { name: /Ёлка в логе/ })).toBeVisible();

  const snapshotPath = join(profile, "working-app.sqlite");
  await app.evaluate(({ dialog }, selectedPath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: selectedPath });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  }, snapshotPath);
  await openSettings(page, "Данные и копии");
  await page.getByRole("button", { name: "Создать backup" }).click();
  await expect(page.getByRole("status").filter({ hasText: "SQLite-копия сохранена" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Восстановить из файла" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Данные восстановлены" })).toBeVisible({ timeout: 15_000 });

  const bridgeConfig = await page.evaluate(async () => (window as unknown as { sb: { shell: { getMcpConfig?: () => Promise<string> } } }).sb.shell.getMcpConfig?.());
  expect(bridgeConfig).toContain("--mcp-bridge");
  expect(bridgeConfig).toContain(join(profile, "second-brain-dev"));
  const serverConfig = (JSON.parse(bridgeConfig!) as { mcpServers: Record<string, { command: string; args: string[] }> }).mcpServers["second-brain"]!;
  const bridgeRequests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "working-app-e2e", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search", arguments: { query: "PostgreSQL connection pool", limit: 5 } } },
  ].map((request) => JSON.stringify(request)).join("\n") + "\n";
  const bridge = spawnSync(serverConfig.command, [...serverConfig.args, "--no-sandbox"], {
    encoding: "utf8",
    input: bridgeRequests,
    timeout: 15_000,
    env: { ...process.env, HOME: profile, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome, XDG_RUNTIME_DIR: join(profile, "runtime") },
  });
  expect(bridge.status, bridge.stderr).toBe(0);
  const bridgeResponses = bridge.stdout.trim().split("\n").map((line) => JSON.parse(line) as { id: number; result?: { tools?: { name: string }[]; structuredContent?: { items?: { id: string }[] } } });
  expect(bridgeResponses.find((response) => response.id === 2)?.result?.tools?.map((tool) => tool.name)).toContain("search");
  expect(bridgeResponses.find((response) => response.id === 3)?.result?.structuredContent?.items?.length).toBeGreaterThan(0);

  await app.close();
  app = undefined;
  const db = new DatabaseSync(join(profile, "second-brain-dev", "data", "second-brain.db"), { readOnly: true });
  try {
    const stored = db.prepare("SELECT data FROM settings").all() as { data: string }[];
    expect(stored.map(({ data }) => data).join("\n")).not.toContain("test-key-secret-marker");
    const messages = db.prepare("SELECT data FROM messages").all() as { data: string }[];
    expect(messages.map(({ data }) => data).join("\n")).not.toContain("sk-e2e-source-secret-1234567890");
    expect(messages.map(({ data }) => data).join("\n")).toContain("[MASKED:api_key]");
  } finally { db.close(); }
  started = await startApp(profile, undefined, { onboarded: false, env: { CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome } });
  app = started.app;
  await menuLink(started.page, "Поиск").click();
  await search(started.page, "PostgreSQL connection pool");
  await expect(resultOf(started.page, "Сообщение", "PostgreSQL connection pool")).toBeVisible();
  await expect(resultOf(started.page, "Карточка", "PostgreSQL connection pool")).not.toHaveCount(0);
});
