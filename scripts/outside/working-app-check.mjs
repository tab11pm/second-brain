import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { createServer as createPortServer } from "node:net";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const windows = process.platform === "win32";
// Electron keeps the profile in the real %APPDATA% on Windows, so this check runs only in CI, and only before that profile exists.
const windowsProfile = windows && process.env.APPDATA ? join(process.env.APPDATA, "second-brain") : "";
if (windows && (!process.env.CI || !windowsProfile || existsSync(windowsProfile))) {
  console.error(`The Windows check runs only in CI, and only when no profile exists yet at ${windowsProfile || "%APPDATA%\\second-brain"}.`);
  process.exit(1);
}
const binary = resolve(process.env.SB_APP_BIN ?? join(root, "apps/desktop/release/linux-unpacked/second-brain"));
const work = await mkdtemp(join(tmpdir(), "second-brain-working-app-"));
const home = join(work, "home");
const config = join(work, "config");
const cache = join(work, "cache");
const runtime = join(work, "runtime");
const codexHome = join(home, ".codex");
const profile = windows ? windowsProfile : join(config, "second-brain");
const screenshotPath = resolve(process.env.SB_SCREENSHOT ?? join(tmpdir(), `second-brain-working-app-${process.pid}.png`));
const fixtureText = "The atlas service uses a PostgreSQL connection pool for deployment.";
let appProcess;
let browser;
let modelServer;
let completionCalls = 0;
let appLog = "";

async function waitFor(check, description, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    if (appProcess && (appProcess.exitCode !== null || appProcess.signalCode !== null)) {
      throw new Error(`Application exited before ${description} (code ${appProcess.exitCode}, signal ${appProcess.signalCode})`);
    }
    await delay(250);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

// Main-menu entry by name; the status entry also carries its state text, so it is matched by prefix.
function menuLink(page, name) {
  return page.getByRole("navigation", { name: "Основное меню" }).getByRole("link", { name });
}

// The global search form: wait for the Search screen to commit, then type and press Enter.
async function searchFor(page, query) {
  await page.getByRole("heading", { level: 1, name: "Поиск" }).waitFor();
  const box = page.getByRole("searchbox", { name: "Запрос" });
  await box.fill(query);
  await box.press("Enter");
}

// One Search result item by its type label («Сообщение» or «Карточка») and a phrase in its text.
function resultOf(page, type, text) {
  return page.getByRole("list", { name: "Результаты" }).getByRole("listitem").filter({ hasText: type }).filter({ hasText: text });
}

async function findDevtoolsPort() {
  const server = createPortServer();
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const { port } = server.address();
  await new Promise((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function connectApp(port) {
  const versionUrl = `http://127.0.0.1:${port}/json/version`;
  await waitFor(async () => {
    try { return (await fetch(versionUrl)).ok; } catch { return false; }
  }, "Electron DevTools endpoint");
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  if (!context) throw new Error("Electron did not expose a browser context");
  return context.pages()[0] ?? await context.waitForEvent("page");
}

async function launch() {
  const port = await findDevtoolsPort();
  const env = {
    ...process.env,
    HOME: home,
    CODEX_HOME: codexHome,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    XDG_CONFIG_HOME: config,
    XDG_CACHE_HOME: cache,
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    XDG_RUNTIME_DIR: runtime,
    ...(windows ? { USERPROFILE: home } : {}),
  };
  if (process.env.WAYLAND_DISPLAY && !isAbsolute(process.env.WAYLAND_DISPLAY) && process.env.XDG_RUNTIME_DIR) {
    env.WAYLAND_DISPLAY = join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
  }
  delete env.SB_TEST_NO_INSTANCE_LOCK;
  if (!binary.endsWith(".AppImage")) {
    delete env.APPIMAGE;
    delete env.APPDIR;
  } else {
    env.APPIMAGE = binary;
  }
  const args = [
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${port}`,
    "--password-store=basic_text",
  ];
  // Process groups exist only on POSIX; on Windows the app is stopped by its pid with taskkill.
  appProcess = spawn(binary, args, { cwd: work, env, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
  appProcess.stdout.setEncoding("utf8");
  appProcess.stderr.setEncoding("utf8");
  appProcess.stdout.on("data", (chunk) => { appLog += chunk; });
  appProcess.stderr.on("data", (chunk) => { appLog += chunk; });
  const page = await connectApp(port);
  await waitFor(() => /database: (opened|migrated) v\d+/.test(appLog), "database initialization");
  return page;
}

try {
  if (!binary || !(await stat(binary).then((st) => st.isFile()).catch(() => false))) {
    throw new Error(`Packaged executable not found: ${binary}. Set SB_APP_BIN or run npm run package:linux first.`);
  }
  await mkdir(runtime, { recursive: true, mode: 0o700 });
  await chmod(runtime, 0o700);
  const sessionDir = join(codexHome, "sessions", "2026", "12", "09");
  await mkdir(sessionDir, { recursive: true });
  await writeFile(join(sessionDir, "working-app-fixture.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { id: "working-app-fixture-session", cwd: "/work/atlas-api", timestamp: "2026-12-09T10:00:00Z" } }),
    JSON.stringify({ type: "response_item", payload: { id: "working-app-fixture-message", type: "message", role: "user", content: [{ type: "input_text", text: fixtureText }] } }),
  ].join("\n") + "\n");

  modelServer = createServer((request, response) => {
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
    request.on("data", (part) => { body += part; });
    request.on("end", () => {
      completionCalls += 1;
      if (request.headers.authorization !== "Bearer working-app-local-test-key") {
        response.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "missing test authorization" }));
        return;
      }
      const requestBody = JSON.parse(body);
      const prompt = requestBody.messages?.find((message) => message.content?.includes("[m:"))?.content ?? "";
      const messageId = /\[m:([^\]]+)\]/.exec(prompt)?.[1];
      const output = { cards: [{
        title: "PostgreSQL connection pool",
        summary: "The atlas service uses a PostgreSQL connection pool for deployment.",
        keywords: ["PostgreSQL", "deployment"],
        searchQuestions: ["Which database connection pool does atlas use?"],
        atoms: [{ type: "fact", text: "The atlas service uses PostgreSQL connection pooling.", refs: messageId ? [`m:${messageId}`] : [] }],
      }] };
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 120, completion_tokens: 36 } }));
    });
  });
  await new Promise((resolveListen) => modelServer.listen(0, "127.0.0.1", resolveListen));
  const modelPort = modelServer.address().port;

  let page = await launch();
  const database = join(profile, "data", "second-brain.db");
  const dataDirectory = await stat(dirname(database));
  if ((!windows && (dataDirectory.mode & 0o777) !== 0o700) || !(await stat(database)).isFile()) throw new Error("SQLite database or private data directory is missing");
  await page.getByRole("heading", { level: 1, name: "Какие проекты запомнить?" }).waitFor();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Дальше" }).click();
  await page.getByRole("radio", { name: /^Подключить модель/ }).check();
  // The wizard starts on Codex, where the URL and key fields are hidden: choose the API-key provider first.
  await page.getByRole("radio", { name: "API-ключ", exact: true }).check();
  await page.getByLabel("Базовый URL", { exact: true }).fill(`http://127.0.0.1:${modelPort}/v1`);
  await page.getByLabel("Модель", { exact: true }).fill("local-test-model");
  await page.getByLabel("API-ключ", { exact: true }).and(page.locator("input[type=password]")).fill("working-app-local-test-key");
  await page.getByRole("button", { name: "Сохранить настройки" }).click();
  await page.getByRole("button", { name: "Понимаю, сохранить" }).click();
  await page.getByRole("button", { name: "Начать импорт" }).click();
  await page.getByRole("heading", { level: 1, name: "Обработка" }).waitFor();
  await waitFor(() => completionCalls > 0, "local model card generation", 60_000);
  // The AI row's «Готово» cell counts finished cards (not 0), so the search below finds the message and the card.
  await page
    .getByRole("table")
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: "AI-обработка", exact: true }) })
    .getByRole("cell")
    .nth(2)
    .filter({ hasText: /[1-9]/ })
    .waitFor({ timeout: 60_000 });

  await menuLink(page, "Поиск").click();
  await searchFor(page, "PostgreSQL connection pool");
  await resultOf(page, "Сообщение", "PostgreSQL connection pool").waitFor({ timeout: 20_000 });
  // The fixture yields more than one card with this title: at least one card item is enough.
  await waitFor(async () => (await resultOf(page, "Карточка", "PostgreSQL connection pool").count()) > 0, "card in search results", 20_000);

  const configJson = await page.evaluate(() => globalThis.window.sb.shell.getMcpConfig());
  const mcp = JSON.parse(configJson).mcpServers["second-brain"];
  if (binary.endsWith(".AppImage") && resolve(mcp.command) !== binary) {
    throw new Error(`AppImage MCP config must use the stable executable path ${binary}, got ${mcp.command}`);
  }
  const bridgeInput = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "outside-check", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search", arguments: { query: "PostgreSQL connection pool", limit: 5 } } },
  ].map((item) => JSON.stringify(item)).join("\n") + "\n";
  const bridgeEnv = { ...process.env, HOME: home, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: join(home, ".claude"), XDG_CONFIG_HOME: config, XDG_RUNTIME_DIR: runtime, ...(windows ? { USERPROFILE: home } : {}) };
  if (binary.endsWith(".AppImage")) bridgeEnv.APPIMAGE = binary;
  else delete bridgeEnv.APPIMAGE;
  const bridge = spawnSync(mcp.command, [...mcp.args], {
    encoding: "utf8", input: bridgeInput, timeout: 20_000,
    env: bridgeEnv,
  });
  if (bridge.status !== 0) throw new Error(`Packaged MCP bridge failed (${bridge.status}): ${bridge.stderr}`);
  const responses = bridge.stdout.trim().split("\n").map((line) => JSON.parse(line));
  if (!responses.find((item) => item.id === 2)?.result?.tools?.some((tool) => tool.name === "search")) throw new Error("MCP tools/list omitted search");
  if (!responses.find((item) => item.id === 3)?.result?.structuredContent?.items?.length) throw new Error("MCP search returned no imported records");

  await page.screenshot({ path: screenshotPath, fullPage: true });
  await page.evaluate(() => globalThis.window.sb.shell.setCloseAction("quit"));
  await page.bringToFront();
  const cdp = await browser.newBrowserCDPSession();
  const closeResult = await cdp.send("Browser.close").then(() => "sent", (error) => `send failed: ${error.message}`);
  console.log(`Graceful browser close request: ${closeResult}`);
  await waitFor(() => appProcess.exitCode !== null || appProcess.signalCode !== null, "clean application quit", 30_000);
  if (appProcess.exitCode !== 0) throw new Error(`Application did not quit cleanly (code ${appProcess.exitCode}, signal ${appProcess.signalCode})`);
  appProcess = undefined;
  await browser.close().catch(() => undefined);
  browser = undefined;

  page = await launch();
  await menuLink(page, "Поиск").click();
  await searchFor(page, "PostgreSQL connection pool");
  await resultOf(page, "Сообщение", "PostgreSQL connection pool").waitFor({ timeout: 20_000 });
  // The fixture yields more than one card with this title: at least one card item is enough.
  await waitFor(async () => (await resultOf(page, "Карточка", "PostgreSQL connection pool").count()) > 0, "card in search results", 20_000);
  const retainedSettings = await page.evaluate(() => globalThis.window.sb.core.call("getProviderSettings", []));
  if (!retainedSettings?.ok || retainedSettings.value?.baseUrl !== `http://127.0.0.1:${modelPort}/v1` || retainedSettings.value?.model !== "local-test-model") {
    throw new Error("Provider settings did not persist across packaged restart");
  }
  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log(`Packaged real-workflow check passed; screenshot: ${screenshotPath}`);
} catch (error) {
  console.error(error);
  console.error(`App log: ${appLog}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch((error) => console.warn(`Browser cleanup: ${error.message}`));
  if (appProcess && appProcess.exitCode === null && appProcess.signalCode === null && windows) {
    // /T also stops the app's child processes, which have no group to be killed through here.
    spawnSync("taskkill", ["/pid", String(appProcess.pid), "/T", "/F"], { stdio: "ignore" });
  } else if (appProcess && appProcess.exitCode === null && appProcess.signalCode === null) {
    try { process.kill(-appProcess.pid, "SIGTERM"); } catch (error) {
      if (error.code !== "ESRCH") console.warn(`Application cleanup: ${error.message}`);
    }
    await Promise.race([new Promise((resolveExit) => appProcess.once("exit", resolveExit)), delay(5_000)]);
    if (appProcess.exitCode === null && appProcess.signalCode === null) {
      try { process.kill(-appProcess.pid, "SIGKILL"); } catch (error) {
        if (error.code !== "ESRCH") console.warn(`Application cleanup: ${error.message}`);
      }
    }
  }
  await new Promise((resolveClose) => modelServer?.close(() => resolveClose()) ?? resolveClose());
  // Windows may still hold files of the app for a moment after it exits.
  await rm(work, { recursive: true, force: true, maxRetries: windows ? 10 : 0, retryDelay: windows ? 500 : 0 });
}
