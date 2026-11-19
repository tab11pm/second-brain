# S2-1 — оболочка Electron: дизайн

Дата: 18 ноября 2026 года
Контракт: [SPEC.md](../../../SPEC.md) — §6.2, §6.3, §10, §11, §13, LLM-07, NFR-02, NFR-08. Исследования: [docs/research/stage2/02](../../research/stage2/02-prebuilt-ui-plugins.md) (схема `app://`, CSP), [04](../../research/stage2/04-sqlite-fts5.md) (рецепт упаковки). Требования SPEC не дублируются, а упоминаются по ID.

## Цель и граница

Тот же React-интерфейс работает в окне Electron. Ядро живёт в отдельном процессе core-host (`utilityProcess`), интерфейс обращается к нему только через типизированный канал с проверкой каждого сообщения. Ключ модели хранится через safeStorage. У приложения свой профиль данных.

Не входит: SQLite (S2-2; до него данные в памяти до выхода), реальные коннекторы, адаптер FS и планировщик синхронизации (S2-3), MCP bridge (S2-5), пакеты плагинов и загрузка UI-плагинов, включая дашборд (S2-6), установщики, Windows и финальная приёмка (S2-7).

## Принятые решения

| Решение | Выбор | Кто решил |
| --- | --- | --- |
| Что запускается в Electron | Пустое рабочее ядро: память, без коннекторов. Демо остаётся только в браузере | Пользователь, 12.11.2026 |
| Закрытие окна | Один раз спросить при первом закрытии; выбор меняется в интерфейсе | Пользователь, 12.11.2026 |
| Канал UI ↔ ядро | Прямой MessagePort между окном и core-host; main только выдаёт порты | Пользователь, 12.11.2026 |
| Electron | `45.3.1`, точная версия (§1.2) | S2-0 |
| Упаковка | electron-builder `26.18.0`, Linux `dir` + AppImage | S2-0, отчёт 02 |
| Сборка кода | Vite для всех четырёх частей; новый сборщик не добавляется | Дизайн |

## 1. Модули

```
apps/core-host/            новый workspace, только Node, без React (§6.2)
  src/main.ts              createCore + цикл заданий + сервер канала + служебный канал с main
  src/schemas.ts           zod-схема аргументов для каждого метода CoreClient
  src/channel-server.ts    приём запросов с MessagePort, проверка, ответы, рассылка событий
apps/desktop/
  electron/main.ts         lock, окно, трей, жизненный цикл, запуск core-host, порты, ключ, shell.json
  electron/preload.ts      contextBridge: sb.core.call / sb.core.onEvent / sb.shell.*
  electron/app-protocol.ts схема app://host/ с защитой от обхода пути
  electron/secret-store.ts safeStorage + файл ключа
  src/electron.tsx         точка входа интерфейса в Electron (без demo/)
  src/app/channel-client.ts CoreClient-прокси поверх порта
```

Типы сообщений канала лежат в `apps/core-host/src/protocol.ts` (это не контракт плагинов, поэтому не в `plugin-sdk`). `apps/desktop` зависит от `@second-brain/core-host` и импортирует оттуда только типы (`import type`).

### core-host

`createCore` с зависимостями:

- `repo`: `createMemoryRepository()`;
- `fs`: объект, все методы которого отклоняются с `SbError` `fs.unavailable` (`shortcut:` комментарий — настоящий адаптер в S2-3);
- `fetch`: глобальный `fetch`;
- `platform`: `process.platform` (linux | win32);
- `bundled`: `[openai-compatible]`; `installCandidates`: `[]`;
- `secrets`: значение в памяти; начальное получает от main, изменения отправляет в main.

Цикл заданий: `core.tick()` с паузой (как `startTicking` в `demo/boot.ts`, без синхронизации и без флагов симулятора). По сообщению `stop` от main: остановить цикл, дождаться текущего `tick`, выйти с кодом 0.

### Интерфейс в Electron

`src/electron.tsx` монтирует тот же `App`. Отличия от демо:

- `CoreClient` — прокси через порт, симулятора и `mcp`-песочницы нет;
- `useSimulator`/`useMcp` возвращают `null` вне демо; `DemoPanel`, `ResetDemo`, `McpSandbox` не отображаются; экран MCP показывает состояние «bridge появится позже» (строка из `ru.ts`);
- `uiPlugins` пуст;
- `Agentation` не подключается.

Бандл Electron не содержит модулей `src/demo/` — это проверяет тест сборки.

## 2. Канал

Main при старте окна и core-host создаёт `MessageChannelMain`, один порт передаёт в `utilityProcess` (`postMessage(…, [port])`), другой — в окно (`webContents.postMessage('core-port', null, [port])`). Preload держит порт у себя и наружу отдаёт только функции. Порты выдаются заново после перезапуска core-host и после перезагрузки окна.

Сообщения:

```ts
type Request  = { id: number; method: keyof CoreClient; args: unknown[] };
type Response = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: SerializedError };
type EventMsg = { event: CoreEvent };
```

- `subscribe` не передаётся как метод: core-host подписывается на ядро сам и рассылает события во все открытые порты; прокси раздаёт их локальным слушателям.
- Разрешены только методы `CoreClient` (кроме `subscribe`). Схемы описаны как `satisfies Record<Exclude<keyof CoreClient, "subscribe">, z.ZodTuple>`: новый метод без схемы не компилируется.
- Неизвестный метод или неверные аргументы → `SbError` `ipc.invalid_request`. В лог пишется только метод и код, без аргументов.
- Ошибка ядра сериализуется через существующий `toSerializedError`; прокси бросает `SbError`.
- Порт закрылся или ядро вышло → все ждущие вызовы отклоняются с `host.unavailable`.

Preload API (единственное, что видит страница):

```ts
sb.core.call(method, args): Promise<unknown>
sb.core.onEvent(cb): () => void
sb.core.onHostState(cb): () => void          // running | stopped(code)
sb.core.restartHost(): Promise<void>
sb.shell.getCloseAction(): Promise<"background" | "quit" | null>
sb.shell.setCloseAction(a: "background" | "quit"): Promise<void>
```

Main проверяет аргументы `sb.shell.*` и `restartHost` и отвечает только своему окну (`event.senderFrame` — `app://host`).

## 3. Ключ (LLM-07)

- Main хранит ключ, зашифрованный `safeStorage.encryptString`, в `userData/provider-key.bin`, права 0600, запись через временный файл и `rename`.
- Хранилище считается доступным, если `safeStorage.isEncryptionAvailable()` и на Linux `safeStorage.getSelectedStorageBackend() !== "basic_text"`. `basic_text` шифрует паролем, зашитым в Chromium, — это открытый текст по сути.
- Хранилище доступно: при старте core-host main расшифровывает файл и передаёт значение по `parentPort`; core-host при изменении ключа шлёт `{secret: string | null}` в main, main шифрует и пишет (или удаляет файл).
- Хранилище недоступно: ключ только в памяти core-host, файл не создаётся.
- В `ProviderSettingsDto` добавляется `keyStorage: "system" | "memory"`. Ядро берёт значение из `CoreDeps.secrets.storage`. Демо отвечает `"memory"`. Экран «Модель» при `"memory"` показывает до сохранения: «Системное хранилище ключей недоступно. Ключ будет храниться только до выхода из приложения» (строка в `ru.ts`).
- Ключ не передаётся через env или argv, не пишется в лог и не попадает в `shell.json`.

## 4. Окно, трей, жизненный цикл

- **Single-instance lock.** Второй запуск разворачивает и фокусирует существующее окно. Переменная `SB_TEST_NO_INSTANCE_LOCK=1` отключает lock только при `!app.isPackaged` (в песочнице агента lock роняет Electron).
- **Окно.** `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`, минимум 1024×700. `will-navigate` за пределы `app://host` отменяется; `setWindowOpenHandler` всегда `deny`, для `https:` вызывает `shell.openExternal` (клик пользователя, §11).
- **Профиль.** Установленная сборка — имя приложения `second-brain` (`~/.config/second-brain`). Из исходников — `second-brain-dev` (`app.setName` до `ready`). Тесты изолируются через `XDG_CONFIG_HOME`.
- **Трей.** Меню «Открыть» и «Выйти» (строки русские, в main — отдельный небольшой словарь).
- **Закрытие окна.** `shell.json` хранит `closeAction`. Если значения нет — `dialog.showMessageBox` с текстом: приложение может работать в фоне, значок в трее, если окружение его показывает, повторный запуск вернёт окно; кнопки «Оставаться в фоне» и «Выходить». Выбор пишется в `shell.json` (0600) и меняется в карточке «Фоновая работа» на экране «Состояние» (только в Electron, через `sb.shell`). Автозапуск не настраивается (выключен по умолчанию, §10).
- **Выход** (трей, Ctrl+Q, `closeAction = quit`). `before-quit` отменяется, пока жив core-host: main шлёт `stop`, ждёт выхода, через 5 с — `kill`, затем завершает приложение.
- **Падение core-host.** Main сообщает окну `stopped(code)`. Интерфейс показывает блокирующую ошибку «Ядро остановилось (код N)» с кнопкой «Перезапустить» и фокусом на ней (NFR-08). Main запускает новый core-host и выдаёт порты. Автоматического перезапуска нет. Данные в памяти при падении теряются — ограничение S2-1, снимается в S2-2.

## 5. Отдача интерфейса и CSP

- Схема `app` регистрируется привилегированной (`standard`, `secure`, `supportFetchAPI`) до `ready`; `app://host/…` отдаёт файлы собранного интерфейса из `app.asar`. Защита от обхода пути — как в отчёте 02: декодирование до разбора, запрет `..`, `.`, пустых сегментов, `\`, NUL, абсолютных путей, проверка префикса после `resolve`. Путь без расширения отдаёт `index.html`.
- Заголовки: `Content-Type` по расширению, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Security-Policy`.
- Electron и при запуске из исходников грузит собранные файлы (`vite build --watch`), без dev-сервера: CSP одинаков в разработке и сборке.
- CSP:

```
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self';
connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'
```

  `sb-plugin:` и хэш import map добавит S2-6.
- Исправления в коде, которые нужны CSP (отчёт 02):
  - `packages/plugin-sdk`: `config({ jitless: true })` первым импортом `src/index.ts`;
  - вставляемые `<style>` — `sonner` 2.0.8 (вставляет при импорте всегда, даже при наличии `dist/styles.css`) и вендорный SL-виджет внутри `DetailsCard` (`<style>` в shadow root и `@font-face` в `<head>`; вендорный код по правилу проекта не меняется) — пропускаются точными хэшами `'sha256-…'` в `style-src`, по комментарию на каждый с источником и версией. `'unsafe-inline'` не используется. Решение пользователя, 18.11.2026;
  - Vite-сборка интерфейса Electron с `assetsInlineLimit: 0`: `data:`-ресурсы CSP блокирует.

## 6. Сборка и упаковка

- Зависимости: `electron@45.3.1` и `electron-builder@26.18.0` (точные версии) в `apps/desktop` devDependencies.
- Vite собирает: интерфейс (`electron.html` → `dist/renderer`), main (Node, ESM), preload (один CJS-файл — требование sandbox), core-host (Node, ESM, все workspace-пакеты внутрь бандла).
- electron-builder: Linux `dir` и AppImage, fuses:
  - `RunAsNode` off, `EnableNodeOptionsEnvironmentVariable` off, `EnableNodeCliInspectArguments` off;
  - `EnableEmbeddedAsarIntegrityValidation` on, `OnlyLoadAppFromAsar` on.
- Скрипты корня: `build:electron`, `start:electron` (сборка из исходников), `package:linux`, `e2e:electron`.
- Рецепт окружения песочницы — память `sandbox-electron` и отчёт 04 («Упаковка»).

## 7. Тесты

Автоматические (исполнитель гоняет в песочнице):

| Что | Как |
| --- | --- |
| Канал | vitest на `MessageChannel` из `node:worker_threads`: запрос/ответ, ошибка ядра, событие, неизвестный метод, неверные аргументы, ждущие вызовы при закрытии порта, аргументы не попадают в лог |
| Контракт | каждый метод `CoreClient` через канал против `createCore` (память, фейковые коннектор и провайдер из `@second-brain/core/testing`) даёт тот же результат или ту же ошибку, что прямой вызов |
| Ключ | фейковый `safeStorage`: доступно — файл 0600 без открытого текста ключа, чтение после «перезапуска»; `basic_text` и недоступно — файла нет, `keyStorage: "memory"` |
| `app://` | варианты обхода пути отклоняются; deep route даёт `index.html`; заголовки на месте |
| Бандл | в собранном интерфейсе Electron нет модулей `src/demo/` |
| e2e Electron | Playwright `_electron` на сборке из исходников, `--no-sandbox --ozone-platform=headless`, `SB_TEST_NO_INSTANCE_LOCK=1`, временный `XDG_CONFIG_HOME`: окно и ядро работают; путь «ключ в памяти»; диалог первого закрытия (тест подменяет `dialog.showMessageBox` через `electronApp.evaluate`, продуктовых крючков нет); выбор сохраняется; «Выйти» завершает core-host; падение core-host → ошибка → «Перезапустить» работает; обход всех экранов с нулём `securitypolicyviolation`, вставленный inline-`<script>` блокируется (отрицательный контроль) |
| Регрессия | `npm run typecheck`, `lint`, `test`, `e2e` (браузерное демо) зелёные |

Скрипт вне песочницы (пользователь запускает в обычном терминале; оркестратор читает его целиком до передачи). Упакованная сборка, временный `HOME`:

1. Sandbox Chromium работает без `--no-sandbox`.
2. Второй запуск не создаёт второй процесс, окно фокусируется.
3. Ключ через системный keyring переживает перезапуск; в `provider-key.bin` нет открытого текста.
4. После «Выйти» нет процесса core-host.
5. `kill -9` core-host → ошибка в интерфейсе, «Перезапустить» поднимает ядро.
6. Fuses соответствуют §6 (`npx @electron/fuses read`).
7. Значок в трее виден (скрипт спрашивает пользователя).

Скрипт удаляет только то, что создал сам, и убивает только свои PID.

## 8. Изменения SPEC

- LLM-07: поле `keyStorage` и правило `basic_text` = недоступно.
- §10: диалог первого закрытия, `shell.json`, карточка «Фоновая работа».
- §6.3: схема протокола канала и место схем (`apps/core-host`).

## 9. Готово, когда

- все автоматические проверки §7 зелёные в песочнице;
- скрипт вне песочницы проходит 7/7 на Linux;
- SPEC дополнен по §8;
- браузерное демо работает как раньше.

## Риски

| Риск | Что делаем |
| --- | --- |
| Хэши стилей `sonner` и SL-виджета устаревают при обновлении библиотеки или файла шрифта | CSP-e2e падает и печатает новый хэш; версии закреплены в lock |
| Workspace-пакеты (TS-исходники) в бандле core-host и main | Vite собирает их внутрь; проверяется запуском упакованной сборки уже в S2-1 |
| Playwright не управляет упакованной сборкой (fuse inspect off) | Упакованную сборку проверяет скрипт вне песочницы |
| Трей невидим в части окружений Linux | Диалог первого закрытия и повторный запуск возвращают окно |
