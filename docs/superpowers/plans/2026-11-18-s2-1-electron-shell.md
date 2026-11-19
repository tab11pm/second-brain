# S2-1 оболочка Electron — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** тот же React-интерфейс в окне Electron, ядро в `utilityProcess` core-host, прямой проверяемый канал через MessagePort, ключ через safeStorage, строгий CSP, упаковка Linux `dir` + AppImage.

**Architecture:** новый workspace `apps/core-host` (Node, без React) содержит ядро-хост, протокол канала, zod-схемы всех методов `CoreClient`, сервер и клиент канала. `apps/desktop/electron/` — main и preload Electron. Renderer получает отдельную точку входа `src/electron.tsx` без демо-кода. Все четыре части собирает Vite в `apps/desktop/dist/`, который одновременно служит каталогом приложения для `electron` и для electron-builder.

**Tech Stack:** Electron 45.3.1, electron-builder 26.18.0, Vite 8 (rolldown), React 19, zod 4, vitest, Playwright `_electron`.

**Spec:** `docs/superpowers/specs/2026-11-18-s2-1-electron-shell-design.md` (дальше — «дизайн»). Исполнитель читает дизайн целиком до начала задачи.

## Global Constraints

- `electron` ровно `45.3.1`, `electron-builder` ровно `26.18.0` (без `^`), обе в devDependencies `apps/desktop`. Других новых зависимостей нет.
- `apps/core-host` не импортирует `react`, `react-dom`, `@second-brain/ui`, `@second-brain/desktop` (eslint-правило, задача 2).
- Renderer (`apps/desktop/src/**`) не импортирует `electron` и `node:*`; в бандл Electron не попадает ни один модуль `apps/desktop/src/demo/` (guard-плагин сборки, задача 6).
- Ключ не передаётся через env/argv, не пишется в лог, `shell.json`, сообщения об ошибках. В логах канала — только имя метода и код ошибки.
- Пользовательские строки интерфейса — в `apps/desktop/src/app/i18n/ru.ts`; строки main (трей, диалог) — в `apps/desktop/electron/strings.ts`. Язык — русский.
- Файлы в `userData` (`provider-key.bin`, `shell.json`) пишутся с правами `0o600` через временный файл и `rename`.
- Песочница агента: `socket(AF_UNIX)` запрещён, single-instance lock роняет Electron, нет keyring, нет user namespaces. Запуск Electron здесь — только с `--no-sandbox --ozone-platform=headless`, `SB_TEST_NO_INSTANCE_LOCK=1` и временным `XDG_CONFIG_HOME`. Эти флаги только для тестов, в продуктовый код и сборку `--no-sandbox` не попадает.
- Окружение для установки и упаковки (из `docs/research/stage2/04-sqlite-fts5.md`, «Упаковка»):
  ```bash
  export npm_config_cache="$TMPDIR/npm-cache" npm_config_update_notifier=false
  export electron_config_cache="$TMPDIR/electron-cache" ELECTRON_CACHE="$TMPDIR/electron-cache"
  export XDG_CACHE_HOME="$TMPDIR/xdg-cache" ELECTRON_BUILDER_CACHE="$TMPDIR/electron-builder-cache"
  export NODE_USE_ENV_PROXY=1 CSC_IDENTITY_AUTO_DISCOVERY=false
  node node_modules/electron/install.js   # Electron 45 не скачивает бинарник при npm install
  ```
  Bash-вызовам, которые качают, нужны `allowed_domains`: `registry.npmjs.org`, `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`.
- Никогда не читать и не трогать `~/.codex`, `~/.claude`, настоящий `~/.config/second-brain*`. Каждый запуск Electron — с временным `XDG_CONFIG_HOME` под `$TMPDIR`.
- Навигация по коду: если есть `graphify-out/graph.json`, сначала `graphify query "<вопрос>"`, сырые файлы — только для найденных строк.
- Каждая задача заканчивается зелёными `npm run typecheck`, `npm run lint`, `npm test` и коммитом только своих файлов. Не коммитить `.claude/` и пустые dotfiles в корне (`.bashrc`, `.profile`, `.gitconfig`, `.mcp.json`, `.vscode`, `.idea` и т. п.). Задачи 6–8 дополнительно гоняют `npm run e2e` (браузерное демо) и `npm run e2e:electron`.

## Review Focus

1. Вызов `CoreClient` до прихода порта (сразу после загрузки страницы) или во время перезагрузки окна не теряется и не висит: preload ставит вызовы в очередь до порта — тест в задаче 5.
2. `provider-key.bin` не расшифровывается (сменился keyring, файл испорчен) → ключа нет, `keyStorage: "system"`, в лог только код, старт не падает — тест в задаче 4.
3. Диалог первого закрытия закрыт через Esc → окно остаётся открытым, `shell.json` не создаётся — e2e в задаче 7.
4. «Выйти», пока идёт `tick`, или core-host не отвечает на `stop` → через 5 с `kill`, приложение выходит — тест хоста в задаче 3, e2e в задаче 7.
5. Испорченный `shell.json` (не JSON, неизвестное значение) → считается «не задано», диалог появится снова — тест в задаче 4.

---

### Task 1: поле `keyStorage` в контракте провайдера

**Files:**
- Modify: `packages/plugin-sdk/src/api.ts` (`ProviderSettingsDto`)
- Modify: `packages/core/src/create-core.ts` (`CoreDeps.secrets`, `getProviderSettings`)
- Modify: `apps/desktop/src/demo/boot.ts` (объект `secrets`)
- Modify: `apps/desktop/src/app/screens/Model/ProviderForm.tsx`, `apps/desktop/src/app/i18n/ru.ts`
- Modify: тестовые фабрики, которые строят `ProviderSettingsDto` или `CoreDeps` (`packages/core/src/create-core.test.ts`, `apps/desktop/src/app/testing/fake-core.tsx`, `apps/desktop/src/app/screens/Model/Model.test.tsx` и др. — найти по ошибкам `tsc`)
- Test: `packages/core/src/create-core.test.ts`, `apps/desktop/src/app/screens/Model/Model.test.tsx`

**Interfaces:**
- Produces: `ProviderSettingsDto.keyStorage: "system" | "memory"`; `CoreDeps.secrets: { get(): string | null; set(v: string | null): void; storage: "system" | "memory" }`.

- [ ] **Step 1: Write the failing tests**
  - core: `getProviderSettings returns keyStorage from deps` — ядро с `secrets.storage = "system"` возвращает `keyStorage: "system"`, с `"memory"` — `"memory"`.
  - Model: `warns before saving when key storage is memory` — при `keyStorage: "memory"` до нажатия «Сохранить» виден текст `ru["provider.key.memoryOnly"]`; при `"system"` текста нет.
- [ ] **Step 2: Run `npx vitest run packages/core/src/create-core.test.ts apps/desktop/src/app/screens/Model` — FAIL**
- [ ] **Step 3: Implement.** `getProviderSettings` кладёт `keyStorage: deps.secrets.storage`. Демо: `storage: "memory"`. `ru["provider.key.memoryOnly"] = "Системное хранилище ключей недоступно. Ключ будет храниться только до выхода из приложения."` Предупреждение — рядом с полем ключа (`Alert` из `@second-brain/ui`).
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test` — PASS**
- [ ] **Step 5: Commit** `feat(core): report where the provider key is stored`

### Task 2: workspace `apps/core-host`, протокол, сервер и клиент канала

**Files:**
- Create: `apps/core-host/package.json` (`@second-brain/core-host`, private, `type: module`, exports `"./protocol": "./src/protocol.ts"`, `"./client": "./src/channel-client.ts"`, `"./bridge": "./src/bridge.ts"`; deps `@second-brain/core`, `@second-brain/plugin-sdk`, `@second-brain/plugin-openai-compatible`, `zod`)
- Create: `apps/core-host/tsconfig.json` (как `packages/core`, `types: ["node"]`, references core, plugin-sdk, plugins/openai-compatible)
- Create: `apps/core-host/src/protocol.ts`, `src/channel-server.ts`, `src/channel-client.ts`, `src/bridge.ts`
- Modify: `tsconfig.json` (reference), `vitest.config.ts` (`project("apps/core-host")`), `eslint.config.js` (запрет react/ui/desktop для `apps/core-host/**`)
- Test: `apps/core-host/src/channel.test.ts`

**Interfaces:**
- Produces (`protocol.ts`):
  ```ts
  export type CoreMethod = Exclude<keyof CoreClient, "subscribe">;
  export const CORE_METHODS: readonly CoreMethod[];           // все методы; полнота проверяется типом
  export type Request = { id: number; method: string; args: unknown[] };
  export type CallResult = { ok: true; value: unknown } | { ok: false; error: SerializedError };
  export type Response = { id: number } & CallResult;
  export type EventMsg = { event: CoreEvent };
  export type MainToHost =
    | { type: "init"; secret: string | null; keyStorage: "system" | "memory" }
    | { type: "port" }            // MessagePort приходит в ports[0]
    | { type: "stop" };
  export type HostToMain = { type: "ready" } | { type: "secret"; value: string | null };
  export interface Wire { send(msg: unknown): void; onMessage(cb: (msg: unknown) => void): void; onClose(cb: () => void): void }
  export const INVALID_REQUEST = "ipc.invalid_request"; export const HOST_UNAVAILABLE = "host.unavailable";
  ```
  Полнота `CORE_METHODS`: `const _all: Record<CoreMethod, true> = {...}` и `Object.keys` от него — пропущенный метод не компилируется.
- Produces (`channel-server.ts`): `serveCore(wire: Wire, core: CoreClient, schemas: Partial<Record<CoreMethod, z.ZodType<unknown[]>>>, log: (line: string) => void): void` — проверяет `id` (целое), `method ∈ CORE_METHODS` и схему, вызывает метод, отвечает `Response`. Ошибка ядра → `toSerializedError`. Метод без схемы в карте → `INVALID_REQUEST`.
- Produces (`channel-server.ts`): `broadcastEvents(core: CoreClient): { add(wire: Wire): void; stop(): void }` — одна подписка на ядро; `add` сразу вешает `onClose` (удаление); `send`, который бросает, удаляет wire и не прерывает рассылку.
- Produces (`channel-client.ts`): `createCallClient(): { attach(wire: Wire): void; call(method: CoreMethod, args: unknown[]): Promise<CallResult>; onEvent(cb: (e: CoreEvent) => void): () => void; failAll(): void }` — вызовы до `attach` ставятся в очередь и уходят после; `failAll` и `onClose` текущего wire завершают все ждущие вызовы `{ ok: false, error: { code: HOST_UNAVAILABLE, … } }`. `call` никогда не отвергает промис.
- Produces (`bridge.ts`): тип `SbBridge` — то, что preload кладёт в `window.sb` (дизайн §2): `core: { call, onEvent, onHostState(cb: (s: HostState) => void): () => void; restartHost(): Promise<void> }`, `shell: { getCloseAction(): Promise<CloseAction | null>; setCloseAction(a: CloseAction): Promise<void> }`; `type HostState = { state: "running" } | { state: "stopped"; code: number | null }`; `type CloseAction = "background" | "quit"`.

- [ ] **Step 1: Write the failing tests** (`channel.test.ts`, wire из `MessageChannel` `node:worker_threads` через тестовый помощник):
  - `answers a valid call` — стаб `CoreClient` с `getStatus` → `{ok:true,value}`.
  - `serializes core errors` — метод бросает `new SbError({code:"x.y",…})` → `{ok:false,error.code:"x.y"}`; обычный `Error` → `code:"internal"`.
  - `rejects unknown method and bad args` — `method:"constructor"`, `"__proto__"`, `"deleteEverything"` и неверные аргументы по схеме → `INVALID_REQUEST`; стаб не вызван.
  - `does not log arguments` — аргументы со строкой `"sk-secret-123"`: ни одна строка `log` её не содержит.
  - `queues calls until a wire is attached`.
  - `fails pending calls when the wire closes` и `on failAll` → `HOST_UNAVAILABLE`.
  - `broadcasts events to every wire and forgets closed ones`.
- [ ] **Step 2: `npx vitest run apps/core-host` — FAIL**
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test` — PASS**
- [ ] **Step 5: Commit** `feat(core-host): typed message channel between UI and core`

### Task 3: схемы всех методов, контрактный тест, процесс-хост

**Files:**
- Create: `apps/core-host/src/schemas.ts`, `src/host.ts`, `src/main.ts`
- Test: `apps/core-host/src/contract.test.ts`, `src/host.test.ts`

**Interfaces:**
- Consumes: Task 2 целиком.
- Produces (`schemas.ts`): `coreClientSchemas: { [K in CoreMethod]: z.ZodType<Parameters<CoreClient[K]>> }` — `z.tuple` на метод, объекты `z.strictObject`, необязательные аргументы как в `api.ts`.
- Produces (`host.ts`):
  ```ts
  export interface HostIo {
    send(m: HostToMain): void;
    onMessage(cb: (m: MainToHost, port: Wire | null) => void): void;
    exit(code: number): void;
  }
  export function runHost(io: HostIo, o?: { tickMs?: number; makeCore?: (secrets: CoreDeps["secrets"]) => Promise<Core> }): void
  ```
  Ждёт `init`; создаёт ядро (по умолчанию дизайн §1 «core-host»: `createMemoryRepository()`, `fs` с методами, отклоняющимися `SbError {code:"fs.unavailable"}` и комментарием `// shortcut: настоящий адаптер FS — в S2-3`, глобальный `fetch`, `platform` из `process.platform` (`win32` → `"win32"`, иначе `"linux"`), `bundled: [openaiCompatible]`, `installCandidates: []`); шлёт `ready`; `secrets.set` шлёт `{type:"secret"}` только при `keyStorage === "system"`; на `port` — `serveCore` + `broadcast.add(wire)`; цикл `core.tick()` раз в `tickMs` (по умолчанию 500), ошибки тика логируются кодом; на `stop` — цикл останавливается, текущий тик дожидается, `exit(0)`.
- Produces (`main.ts`): только связывает `process.parentPort` (Electron `utilityProcess`, сообщения `e.data`, порты `e.ports[0]` — `MessagePortMain`, нужен `.start()`) с `runHost`.

- [ ] **Step 1: Write the failing tests**
  - contract: `every CoreClient method behaves the same through the channel` — два ядра с одинаковыми фейковыми зависимостями (как в `packages/core/src/create-core.test.ts`: `createMemoryRepository`, `createFakeConnector`, `createFakeProvider` из `@second-brain/core/testing`, фиксированное `now`); одна и та же последовательность вызовов всех `CORE_METHODS` прямо и через канал; результаты и коды ошибок равны. Тест падает, если какой-то метод из `CORE_METHODS` не вызван.
  - schemas: `rejects extra keys and wrong types` для `search`, `saveProviderSettings`, `updateProjectSelection`.
  - host: `waits for init before creating the core`; `sends secret to main only for system storage`; `stop waits for the running tick and exits 0`; `serves a port after init`.
- [ ] **Step 2: `npx vitest run apps/core-host` — FAIL**
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test` — PASS**
- [ ] **Step 5: Commit** `feat(core-host): schemas for every core method and the host process`

### Task 4: чистые модули main — ключ, `shell.json`, схема `app://`

**Files:**
- Create: `apps/desktop/electron/secret-store.ts`, `shell-settings.ts`, `app-protocol.ts`, `strings.ts`, `tsconfig.json` (`types: ["node"]`, `rootDir: "."`, references core-host)
- Modify: `tsconfig.json` (reference), `vitest.config.ts` (новый `project("apps/desktop/electron")` в node; у проекта `apps/desktop` исключить `electron/**`)
- Test: `apps/desktop/electron/secret-store.test.ts`, `shell-settings.test.ts`, `app-protocol.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // secret-store.ts
  export interface SafeStorageLike { isEncryptionAvailable(): boolean; getSelectedStorageBackend?(): string; encryptString(s: string): Buffer; decryptString(b: Buffer): string }
  export function createSecretStore(o: { dir: string; safe: SafeStorageLike; platform: NodeJS.Platform; log: (l: string) => void }):
    { storage: "system" | "memory"; read(): string | null; write(v: string | null): void }
  // shell-settings.ts
  export function readCloseAction(dir: string): CloseAction | null;
  export function writeCloseAction(dir: string, a: CloseAction): void;
  // app-protocol.ts
  export const CSP: string;                                   // дизайн §5, хэши добавит задача 7
  export function resolveAppPath(root: string, url: string): string | null;
  export function appHeaders(file: string): Record<string, string>;
  ```
  `storage` = `"system"`, если `isEncryptionAvailable()` и (не linux или `getSelectedStorageBackend() !== "basic_text"`), иначе `"memory"`. В режиме `"memory"` `read()` → `null`, `write` ничего не пишет. `resolveAppPath`: только хост `host`; правила обхода — дизайн §5; путь без расширения → `index.html`.
- `strings.ts`: `trayOpen "Открыть"`, `trayQuit "Выйти"`, `closeTitle "Закрыть окно"`, `closeMessage "Second Brain может работать в фоне: значок в трее, если окружение его показывает. Повторный запуск приложения вернёт окно."`, `closeStay "Оставаться в фоне"`, `closeQuit "Выходить"`.

- [ ] **Step 1: Write the failing tests**
  - secret-store: system → после `write("sk-test-42")` файл `provider-key.bin` существует, режим `0o600`, байты не содержат `sk-test-42`; новый store на том же каталоге `read()` → `"sk-test-42"`; `write(null)` удаляет файл. `basic_text` на linux и `isEncryptionAvailable:false` → `storage:"memory"`, файл не создаётся. `decryptString` бросает → `read()` = `null`, лог содержит код, но не содержимое файла.
  - shell-settings: запись/чтение; режим `0o600`; не-JSON, `{"closeAction":"x"}`, отсутствие файла → `null`.
  - app-protocol: `app://host/index.html` и `app://host/search/deep` → index; `app://host/assets/a.js` → файл; `null` для `app://evil/index.html`, `app://host/../x`, `%2e%2e/x`, `%2F..%2Fx`, `a\\b`, `%00`, `app://host//etc/passwd`; `appHeaders` содержит `Content-Security-Policy` = `CSP`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, верный `Content-Type` для `.html`, `.js`, `.css`, `.woff2`, `.svg`.
- [ ] **Step 2: `npx vitest run apps/desktop/electron` — FAIL**
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test` — PASS**
- [ ] **Step 5: Commit** `feat(desktop): key store, shell settings and app protocol for Electron main`

### Task 5: интерфейс без демо — опциональные симулятор, MCP, оболочка

**Files:**
- Modify: `apps/desktop/src/app/core-context.tsx`, `App.tsx`, `main.tsx` (передаёт `simulator`, `mcp`, `shell: null`)
- Modify: `apps/desktop/src/app/layout/DemoPanel.tsx`, `screens/Data/ResetDemo.tsx`, `screens/Mcp/Mcp.tsx`, `screens/Mcp/McpConfig.tsx`, `screens/Status/Status.tsx`, `i18n/ru.ts`
- Create: `apps/desktop/src/app/layout/HostStopped.tsx`, `apps/desktop/src/app/screens/Status/Background.tsx`, `apps/desktop/src/app/channel-core.ts`
- Test: `apps/desktop/src/app/channel-core.test.ts`, `layout/HostStopped.test.tsx`, `screens/Status/Background.test.tsx`, существующие `Mcp.test.tsx`, `Data.test.tsx`

**Interfaces:**
- Consumes: `SbBridge`, `HostState`, `CloseAction`, `CORE_METHODS` (Task 2).
- Produces:
  ```ts
  // core-context.tsx
  export interface AppBoot { core: CoreClient; simulator: Simulator | null; uiPlugins: PluginModule[]; mcp: McpBoot | null; shell: SbBridge | null }
  useSimulator(): Simulator | null; useMcp(): McpBoot | null; useShell(): SbBridge | null
  // channel-core.ts
  export function createChannelCore(core: SbBridge["core"]): CoreClient   // методы из CORE_METHODS; { ok:false } → throw new SbError(error)
  ```
  `McpBoot` — нынешний `ReadyBoot["mcp"]`. `Simulator` импортируется только как тип.
- Поведение: `DemoPanel`, `ResetDemo`, `McpSandbox` не рендерятся при `null`. `McpConfig` при `mcp === null` показывает `ru["mcp.later"] = "Подключение MCP-клиентов появится в следующей версии."`. `HostStopped` (при `shell !== null`): подписка `onHostState`; при `stopped` — `AlertDialog` с `ru["host.stopped.title"] = "Ядро остановилось"`, текстом `ru["host.stopped.body"] = "Код выхода: {code}. Несохранённые данные в памяти потеряны."` и кнопкой `ru["host.stopped.restart"] = "Перезапустить"` с фокусом; клик → `restartHost()`. `Background` на «Состоянии» (только при `shell !== null`): заголовок `ru["background.title"] = "Фоновая работа"`, выбор `ru["background.stay"] = "Оставаться в фоне"` / `ru["background.quit"] = "Выходить"`, при `null` подпись `ru["background.unset"] = "Спросим при первом закрытии окна."`.

- [ ] **Step 1: Write the failing tests**
  - channel-core: `maps every method to bridge call` (каждый из `CORE_METHODS` вызывает `call(method, args)`); `throws SbError with the same code on ok:false`; `subscribe goes through onEvent`.
  - HostStopped: при событии `stopped` диалог виден, фокус на «Перезапустить», клик вызывает `restartHost`.
  - Background: показывает текущий выбор; смена вызывает `setCloseAction("quit")`; при `null` — подпись «Спросим…».
  - Mcp/Data: при `mcp: null`/`simulator: null` нет песочницы и «Сбросить демо», есть `mcp.later`.
- [ ] **Step 2: `npx vitest run apps/desktop/src` — FAIL**
- [ ] **Step 3: Implement** по Interfaces.
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test && npm run e2e` — PASS (браузерное демо не изменилось)**
- [ ] **Step 5: Commit** `feat(desktop): run the UI without demo services`

### Task 6: main, preload, сборка, первый запуск в Electron

**Files:**
- Create: `apps/desktop/electron/main.ts`, `electron/preload.ts`, `apps/desktop/electron.html`, `apps/desktop/src/electron.tsx`
- Create: `apps/desktop/vite.electron.config.ts` (renderer), `apps/desktop/vite.main.config.ts` (main + preload), `apps/core-host/vite.config.ts`
- Create: `apps/desktop/electron/no-demo-plugin.ts` + test, `playwright.electron.config.ts`, `e2e-electron/shell.spec.ts`, `e2e-electron/tsconfig.json`
- Modify: `apps/desktop/package.json` (devDeps `electron`, `electron-builder`; `@second-brain/core-host` в deps), корневой `package.json` (скрипты), `tsconfig.json`, `eslint.config.js` (renderer не импортирует `electron`/`node:*`)

**Interfaces:**
- Consumes: Tasks 2–5.
- Раскладка сборки (один каталог для запуска из исходников и для упаковки):
  ```
  apps/desktop/dist/package.json        {"name":"second-brain","productName":"Second Brain","version":<из apps/desktop>,"type":"module","main":"electron/main.mjs"}
  apps/desktop/dist/electron/main.mjs   ESM, external: electron, node:*
  apps/desktop/dist/electron/preload.cjs CJS одним файлом, external: electron (требование sandbox)
  apps/desktop/dist/core-host/main.mjs  ESM, все workspace-пакеты внутри, external: node:*
  apps/desktop/dist/renderer/           electron.html → index.html, assetsInlineLimit: 0
  ```
- Скрипты корня: `build:electron` (три сборки + запись `dist/package.json`), `start:electron` (`build:electron`, затем `electron apps/desktop/dist`), `e2e:electron` (`build:electron`, затем `playwright test -c playwright.electron.config.ts`).
- `no-demo-plugin.ts`: `noDemoModules(): Plugin` — хук `load`/`resolveId`: модуль, чей путь содержит `/apps/desktop/src/demo/`, вызывает `this.error`. Тест: функция-хук на фейковом id бросает, на обычном — нет.
- `main.ts` — дизайн §2 и §4 дословно: `userData` = `appData/second-brain` (packaged) или `appData/second-brain-dev` до `ready`; `protocol.registerSchemesAsPrivileged` для `app` до `ready`, `protocol.handle("app", …)` через `resolveAppPath`/`appHeaders` с корнем `dist/renderer`; lock (кроме `!app.isPackaged && SB_TEST_NO_INSTANCE_LOCK === "1"`), `second-instance` разворачивает и фокусирует окно; окно `app://host/index.html` с `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, `minWidth: 1024`, `minHeight: 700`; `will-navigate` вне `app://host/` → `preventDefault`; `setWindowOpenHandler` всегда `{ action: "deny" }`, для `https:` дополнительно `shell.openExternal`; `utilityProcess.fork(dist/core-host/main.mjs)` → `init` (`secret` из `createSecretStore.read()`, `keyStorage`) → на каждый `did-finish-load` новая пара `MessageChannelMain` (host получает `{type:"port"}`, окно — `webContents.postMessage("core-port", null, [port])`); `{type:"secret"}` → `store.write`; трей; `close` окна по `readCloseAction` и диалогу (Esc / `cancelId` → окно не закрывается, ничего не пишется); `before-quit` → `stop`, 5 с, `kill`; `exit` хоста не во время выхода → окну `host-state` `stopped(code)`; IPC `restart-host`, `shell:get-close-action`, `shell:set-close-action` принимаются только от `senderFrame.url`, начинающегося с `app://host/`, аргумент проверяется.
- `preload.ts`: `contextBridge.exposeInMainWorld("sb", bridge satisfies SbBridge)`; держит `createCallClient()`; `ipcRenderer.on("core-port")` → `attach` wire из DOM `MessagePort` (`.start()`); `host-state stopped` → `failAll()`.
- `electron.tsx`: `createChannelCore(window.sb.core)` → `<App boot={{ core, simulator: null, uiPlugins: [], mcp: null, shell: window.sb }} />`, без `Agentation`.

- [ ] **Step 1: Write the failing e2e** `e2e-electron/shell.spec.ts` (`_electron.launch({ args: [appDir, "--no-sandbox", "--ozone-platform=headless"], env: { ...process.env, SB_TEST_NO_INSTANCE_LOCK: "1", XDG_CONFIG_HOME: <tmp> } })`):
  - `opens the window on app://host and shows the status screen`.
  - `core host answers through the channel` — экран «Состояние» без ошибки загрузки.
  - `quit stops the core host` — `electronApp.close()`, затем ни одного процесса из дерева приложения (по PID из `electronApp.process()`) с `utility-sub-type`.
- [ ] **Step 2: `npm run e2e:electron` — FAIL**
- [ ] **Step 3: Implement** по Interfaces. Установка Electron — по Global Constraints.
- [ ] **Step 4: `npm run typecheck && npm run lint && npm test && npm run e2e && npm run e2e:electron` — PASS**
- [ ] **Step 5: Commit** `feat(desktop): Electron shell with the core in a utility process`

### Task 7: CSP, жизненный цикл и ключ — e2e

**Files:**
- Modify: `packages/plugin-sdk/src/index.ts` (первой строкой `import "./zod-jitless";`), Create: `packages/plugin-sdk/src/zod-jitless.ts` (`import { config } from "zod"; config({ jitless: true });`)
- Modify: `apps/desktop/electron/app-protocol.ts` (`CSP`: хэши стилей)
- Create: `e2e-electron/csp.spec.ts`, `e2e-electron/lifecycle.spec.ts`

**Interfaces:**
- Consumes: Task 6.
- Хэши: каждый `'sha256-…'` в `style-src` — с комментарием-источником в коде (`sonner 2.0.8 — __insertCSS`, `SL matte-details-display — shadow <style>`, `SL react-font — @font-face`). Значения брать из `violation.sample`/сообщения Chromium, а не вычислять по исходникам.

- [ ] **Step 1: Write the failing e2e**
  - csp: `no CSP violations across all screens` — `addInitScript` вешает `securitypolicyviolation`-слушатель (сбор в `window.__violations`); обход всех пунктов меню и открытие карточки с `DetailsCard` и тоста `sonner`; ожидается `[]`. При нарушении сообщение теста печатает `effectiveDirective` и `sample`.
  - csp: `inline script is blocked` (отрицательный контроль) — вставка `<script>` с `window.__ran = 1` → `__ran` не определён, одно нарушение `script-src-elem`.
  - lifecycle: `memory key storage warns on the model screen` (в песочнице keyring нет).
  - lifecycle: `first close asks once` — `electronApp.evaluate` подменяет `dialog.showMessageBox` (ответ «Оставаться в фоне»), закрытие окна → процесс жив, `shell.json` = `{"closeAction":"background"}`; повторное закрытие диалог не вызывает.
  - lifecycle: `escape on the close dialog keeps the window` — подмена отвечает `cancelId`; окно на месте, `shell.json` нет.
  - lifecycle: `host crash shows the error and restart works` — `process.kill(hostPid, "SIGKILL")` → виден «Ядро остановилось», «Перезапустить» → «Состояние» снова работает.
  - lifecycle: `quit kills a host that ignores stop` — `process.kill(hostPid, "SIGSTOP")` (замороженный процесс не отвечает на `stop`, а `kill` на него действует), затем «Выйти» → приложение выходит ≤ 7 с, процесса хоста нет. Тестовых крючков в продуктовом коде не добавлять.
  - lifecycle: `blocks navigation and new windows` — `window.open("https://example.com")` не создаёт окно; `location.href = "https://example.com"` оставляет `app://host/`.
- [ ] **Step 2: `npm run e2e:electron` — FAIL**
- [ ] **Step 3: Implement** jitless и хэши; исправить то, что найдут lifecycle-тесты.
- [ ] **Step 4: все проверки Global Constraints — PASS**
- [ ] **Step 5: Commit** `feat(desktop): strict CSP and lifecycle checks for the Electron shell`

### Task 8: упаковка Linux и скрипт проверки вне песочницы

**Files:**
- Create: `apps/desktop/electron-builder.json`
- Create: `scripts/outside/s2-1-check.sh`
- Modify: корневой `package.json` (`package:linux`)

**Interfaces:**
- `electron-builder.json`: `appId: "dev.secondbrain.app"`, `productName: "Second Brain"`, `directories: { app: "dist", output: "release" }`, `asar: true`, `npmRebuild: false`, `linux.target: ["dir", "AppImage"]`, `linux.category: "Utility"`, `electronFuses`: `runAsNode: false`, `enableNodeOptionsEnvironmentVariable: false`, `enableNodeCliInspectArguments: false`, `enableEmbeddedAsarIntegrityValidation: true`, `onlyLoadAppFromAsar: true`. `release/` — в `.gitignore`.
- `package:linux`: `build:electron`, затем `electron-builder --config apps/desktop/electron-builder.json --projectDir apps/desktop --linux --publish never`.
- Проверки в песочнице (без запуска упакованного приложения — lock его здесь роняет): `npx @electron/fuses read --app release/linux-unpacked/second-brain` показывает значения выше; `npx asar list …/app.asar` содержит `/core-host/main.mjs`, `/renderer/index.html`, не содержит `src/`, `node_modules/`.
- `s2-1-check.sh` — дизайн §7, пункты 1–7. Требования: `set -euo pipefail`; временные `HOME` и `XDG_CONFIG_HOME` в `mktemp -d`; запоминает PID того, что запустил, и убивает только их; удаляет только свой временный каталог; ничего не скачивает и не трогает настоящий профиль; запускает `release/linux-unpacked/second-brain` без `--no-sandbox`; шаги 3, 5, 7 интерактивны (`read -p` с понятной инструкцией по-русски); печатает `PASS`/`FAIL` на пункт и итог.

- [ ] **Step 1: Write the check** — шаги «проверки в песочнице» как команды в отчёте задачи; сначала `release/` нет → проверки падают.
- [ ] **Step 2: Implement** конфиг и скрипт `package:linux`; собрать.
- [ ] **Step 3: Проверки в песочнице — PASS; `bash -n scripts/outside/s2-1-check.sh` — OK**
- [ ] **Step 4: Commit** `build(desktop): Linux package with hardened fuses and an outside check script`

### Task 9 (оркестратор, не исполнитель): ревью ветки, скрипт пользователю, SPEC

- [ ] Прочитать `scripts/outside/s2-1-check.sh` целиком, затем отдать пользователю.
- [ ] После 7/7 у пользователя — правки SPEC по дизайну §8, HTML-объяснение итога, мерж в main.
