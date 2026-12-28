# Second Brain: SDK плагинов

Этот документ описывает SDK и два режима запуска: демонстрационные плагины из workspace и устанавливаемые prebuilt-папки плагинов в Electron. Примеры и контракты находятся в `packages/plugin-sdk`, `packages/core` и `examples/`.

Папка устанавливаемого плагина содержит `plugin.json` и указанные в манифесте JavaScript entry-файлы. Хост проверяет и показывает манифест до установки, затем копирует проверенное содержимое в профиль пользователя. Обновление или переустановка требует нового явного подтверждения.

## 1. Манифест (PLG-02)

Манифест — объект `PluginManifest` (`packages/plugin-sdk/src/manifest.ts`). Хост проверяет его через `parseManifest` (zod-схема `manifestSchema`).

| Поле | Тип | Обязательно | Правило |
|---|---|---|---|
| `id` | `string` | да | `^[a-z0-9][a-z0-9.-]{1,63}$`, уникален в хосте |
| `name` | `string` | да | непустая строка |
| `version` | `string` | да | валидная semver-версия плагина |
| `apiVersionRange` | `string` | да | semver-диапазон версий API хоста (см. раздел 5) |
| `description` | `string` | да | |
| `author` | `string` | да | |
| `license` | `string` | да | |
| `capabilities` | `Capability[]` | да | минимум одна из `connector`, `processor`, `llm-provider`, `exporter`, `ui-page` |
| `entries` | `{ backend?: string; ui?: string }` | да | пути входных файлов; сами поля могут быть пустыми |
| `settingsSchema` | `Record<string, unknown>` | нет | в Stage 1 хост не читает |
| `declaredAccess` | `string[]` | нет | декларация доступа, см. раздел 7 |

Значения `processor` и `exporter` допустимы в манифесте, но в `PluginModule` для них нет интерфейсов: в Stage 1 реализованы только `connector`, `llm-provider` и `ui-page`.

Пример: реальный манифест пакета `examples/plugin-template` (`example.json-sessions`):

```ts
const manifest: PluginManifest = {
  id: "example.json-sessions",
  name: strings.manifestName,            // "Пример: JSON-сессии"
  version: "0.1.0",
  apiVersionRange: "^1.0.0",
  description: strings.manifestDescription,
  author: "Second Brain (пример)",
  license: "MIT",
  capabilities: ["connector", "ui-page"],
  entries: { backend: "src/index.ts", ui: "src/StatsPage.tsx" },
  declaredAccess: ["/home/demo/json-sessions"],
};
```

Несовместимый пример `examples/incompatible-plugin` (`example.incompatible`) отличается только `apiVersionRange: "^2.0.0"`. Хост его не запускает (раздел 5).

## 2. Точка входа и capabilities

Модуль плагина — объект `PluginModule`, созданный через `definePlugin` (`packages/plugin-sdk/src/capabilities.ts`):

```ts
export interface PluginModule {
  manifest: PluginManifest;
  activate?(ctx: PluginContext): void | Promise<void>;
  dispose?(): void | Promise<void>;
  connector?: ConnectorCapability;
  llmProvider?: LlmProviderCapability;
  uiPage?: UiPageCapability;
}

export function definePlugin(m: PluginModule): PluginModule {
  return m;
}
```

Пример входа (`examples/plugin-template/src/index.ts`):

```ts
export default definePlugin({
  manifest,
  connector,
  uiPage: { navLabel: strings.navLabel, Component: StatsPage },
});
```

Ниже — интерфейсы capabilities, как они объявлены в SDK.

### 2.1. Коннектор (`connector`)

Коннектор читает сессии из внешнего источника только для чтения.

```ts
export interface DiscoveredSession {
  externalId: string;
  projectPath: string;
  title: string | null;
  lastActivityAt: string | null;
  sizeBytes: number;
  locator: string;
}

export interface SourceMessage {
  externalId: string;
  role: "user" | "assistant" | "tool" | "system";
  order: number;
  text: string;
  eventAt: string | null;
  toolName?: string;
}

export interface SourceIssue {
  kind: "unknown_format" | "incomplete_record" | "access_denied" | "truncated" | "oversized_record";
  locator: string;
  detail: string;
}

export interface ChangePage {
  messages: SourceMessage[];
  cursor: string;
  hasMore: boolean;
  issues: SourceIssue[];
}

export interface SourceDiagnostic {
  status: "ok" | "not_found" | "access_denied" | "unknown_format";
  message: string;
  expected: string;
}

export interface ConnectorCapability {
  parserVersion: string;
  formats: string[];
  defaultRoots(platform: "linux" | "win32"): string[];
  discover(ctx: PluginContext, root: string): Promise<DiscoveredSession[]>;
  readChanges(
    ctx: PluginContext,
    req: { locator: string; cursor: string | null },
    signal: AbortSignal,
  ): Promise<ChangePage>;
  diagnose(ctx: PluginContext, root: string): Promise<SourceDiagnostic>;
}
```

- `discover` возвращает сессии. По контракту он читает не дальше первой строки каждого файла (с окном 1024 символа за пределами перевода строки).
- `readChanges` возвращает только полные строки. Курсор непрозрачен для хоста; коннектор может кодировать версию файла вместе со смещением в UTF-16 единицах после последнего полного перевода строки. Неполная последняя строка не возвращается и не должна сдвигать это смещение. Числовые курсоры старых установок нужно принимать при миграции.
- Для источника есть действие «Перечитать файлы»: оно сбрасывает курсоры и запускает повторный импорт выбранного источника. Это нужно, если файл переписан без изменения размера и времени модификации либо переписана его уже прочитанная часть; автоматическая инкрементальная проверка не хеширует целиком большие файлы.
- `diagnose` сообщает, доступен ли корень источника.

### 2.2. Провайдер модели (`llmProvider`)

```ts
export interface ProviderConfig {
  baseUrl: string;
  model: string;
  apiKey: string; // "" when auth is "none"
  timeoutMs: number;
  maxInputChars: number;
  executablePath?: string; // only for providers that run a local program
}

export interface GenerateResult {
  output: unknown;
  usage: { inputTokens: number; outputTokens: number } | null;
}

export interface LlmProviderCapability {
  auth?: "api-key" | "none"; // default "api-key"; "none" needs no key, URL or model
  defaults?: { timeoutMs: number; maxInputChars: number }; // the settings of this provider's first save
  executable?: string; // base name of the local program it runs, e.g. "codex"; see below
  testConnection(ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal): Promise<void>;
  listModels?(ctx: PluginContext, cfg: ProviderConfig, signal: AbortSignal): Promise<ModelOption[]>;
  generate(
    ctx: PluginContext,
    cfg: ProviderConfig,
    req: { system: string; user: string; jsonSchema: object },
    signal: AbortSignal,
  ): Promise<GenerateResult>;
}

export interface ModelOption {
  id: string;
  name: string;
}
```

Несколько провайдеров могут быть включены одновременно; активен один, его выбирает пользователь. Ключ сохраняется только для того провайдера, для которого введён, и не передаётся другим `api-key` провайдерам. Провайдер с `auth: "none"` получает пустые `apiKey`, `baseUrl` и `model`; `executablePath` — пустая строка или абсолютный путь к файлу с именем `executable` или `executable.exe` (например `codex` / `codex.exe`). Провайдер без `executable` принимает только пустую строку, а поле пути в форме для него не показывается. Имя, кроме букв, цифр, `.`, `_` и `-`, считается отсутствующим. В `ProviderOptionDto` поле `executable` содержит это имя или пустую строку.

`apiKey` приходит из хоста и хранится только в памяти (LLM-07). Плагин не должен писать его в `storage`, логи или экспорт. Для `testConnection` и `listModels` хост передаёт сигнал `AbortSignal.timeout(cfg.timeoutMs)`.

`listModels` необязательный: без него форма модели показывает только текстовое поле. Хост вызывает его с несохранёнными значениями формы и ничего не записывает. Ключ из хранилища передаётся только тому провайдеру, который его сохранил, и только по тому адресу, для которого он сохранён; иначе хост отвечает `auth_failed` без запроса. Список показывается в том порядке, в котором его вернул плагин.

### 2.3. Страница интерфейса (`uiPage`)

```ts
export interface UiPageProps {
  core: CoreClient;
  pluginId: string;
}

// The route is always /p/<pluginId>.
export interface UiPageCapability {
  navLabel: string;
  Component: ComponentType<UiPageProps>;
}
```

Подробности см. в разделе 8.

### 2.4. Контекст плагина (`PluginContext`)

Хост передаёт контекст в `activate` и в методы коннектора и провайдера (`packages/plugin-sdk/src/context.ts`):

```ts
export interface FsEntry {
  path: string;
  kind: "file" | "dir";
  size: number;
  mtime: string;
}

// Offsets in readText are UTF-16 code units.
export interface ReadonlyFs {
  list(dir: string): Promise<FsEntry[]>;
  stat(path: string): Promise<FsEntry | null>;
  readText(path: string, range?: { start?: number; end?: number }): Promise<string>;
}

export interface PluginContext {
  pluginId: string;
  fs: ReadonlyFs;
  fetch: typeof fetch;
  now(): Date;
  logger: {
    info(msg: string, f?: object): void;
    warn(msg: string, f?: object): void;
    error(msg: string, f?: object): void;
  };
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown, schemaVersion: number): Promise<void>;
  };
}
```

- `storage` — key-value хранилище плагина. Значение не больше 64 КБ при JSON-сериализации; иначе `set` выбрасывает `storage_limit_exceeded`.
- Логи выводятся в консоль с префиксом `[plugin:<id>]`.

### 2.5. Клиент ядра (`CoreClient`) и события

`CoreClient` (`packages/plugin-sdk/src/api.ts`) — единственный способ страницы обращаться к ядру: он содержит методы `getStatus`, `listProjects`, `search`, `getRecord`, `listPlugins` и т. д. Полный список и DTO лежат в `api.ts`; их нельзя менять на уровне плагина.

`listModels({ pluginId, baseUrl, apiKey?, executablePath? })` возвращает `{ ok: true, models: ModelOption[] }` или `{ ok: false, error }`. Он вызывает `listModels` провайдера (см. 2.2) с несохранёнными значениями формы: ничего не сохраняет, ограничен 30 секундами. Неизвестный или выключенный провайдер даёт `invalid_settings`; провайдер без `listModels` даёт пустой список.

`subscribe(listener)` получает события `CoreEvent`:

```ts
export type CoreEvent =
  | { type: "source.statusChanged"; sourceId: string }
  | { type: "import.completed"; sourceId: string; projectId: string }
  | { type: "record.changed"; recordId: string }
  | { type: "card.updated"; cardId: string }
  | { type: "job.changed"; jobId: string }
  | { type: "plugin.stateChanged"; pluginId: string };
```

## 3. Жизненный цикл (PLG-03)

Состояния (`PluginDto.state`): `installed`, `enabling`, `enabled`, `disabled`, `error`, `missing`. Каждая запись состояния идёт через `save` и публикует `plugin.stateChanged`.

| Действие | Из состояния | Что делает хост | Результат |
|---|---|---|---|
| установка (`install`) | кандидат без строки | сохраняет `installed`, проверяет манифест и совместимость | `enabling` → `enabled`, либо `error` |
| `enable` | `installed`, `disabled`, `error` | `enabling`, затем `activate(ctx)` | `enabled`, либо `error` |
| `disable` | `enabled`, `error` | `dispose()` (best-effort), затем `disabled` | `disabled` |
| `remove(id, { deleteData })` | любое | `dispose()`, только если плагин активен; удаляет строку | строка удалена; при `deleteData: true` удаляются и знания плагина |
| перезапуск (`init`) | `enabled` или `enabling` | повторно вызывает `activate` | `enabled`, либо `error` |
| перезапуск, модуля нет | любое | строка переводится в `missing` | `missing` |
| `reload` | — | `dispose()` всех активных, затем `init` | состояния пересчитаны |
| `dispose` (остановка) | активные | `dispose()` каждого, ошибки проглатываются | |

Правила, которые важны для плагина:

- Если `activate` выбросил исключение, строка переходит в `error`. Ошибка сериализуется: `SbError` сохраняет свой код, любое другое исключение становится `plugin_activate_failed` с `retryable: true`. Повторить запуск можно через `enable`.
- `dispose` при `disable` вызывается и из `error`, поэтому он должен быть безопасным, даже если `activate` упал на полпути. При `remove` и остановке `dispose` вызывается только у активного плагина.
- Ошибка `dispose` не блокирует `disable`, `remove` или остановку: хост пишет предупреждение в лог.
- Плагин из состояния `missing` включить нельзя (`invalid_state`): его код не найден.
- Строки с `error.code` = `incompatible_api` или `invalid_manifest` заблокированы. `enable` для них выбрасывает `incompatible_api`, `disable` ничего не делает.
- Удаление плагина не удаляет знания без явного подтверждения: только `deleteData: true` удаляет сессии, сообщения, карточки, задания и данные `pluginData`.

## 4. Отмена, ошибки, идемпотентность (PLG-08)

### Отмена и таймауты

Задания ядра выполняются с `AbortController`. Вызов `CoreClient.cancelRunning()` отменяет выполняющиеся задания, и их `AbortSignal` переходит в `aborted`. Методы коннектора и провайдера получают этот сигнал аргументом и обязаны его проверять: длинные операции прерываются, а при отмене бросают `signal.reason` (как в примере коннектора). `timeoutMs` берётся из настроек провайдера; для проверки подключения хост создаёт `AbortSignal.timeout(timeoutMs)`.

### Ошибки

```ts
export interface SerializedError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export class SbError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;
  // constructor(e: SerializedError); toJSON(): SerializedError
}

// Unknown errors never leak their message to the UI or plugins.
export function toSerializedError(e: unknown): SerializedError;
```

- Ошибки, которые плагин хочет показать, бросаются как `SbError` с кодом, сообщением и флагом `retryable`. Сообщение должно быть безопасным для показа пользователю.
- Любое другое исключение превращается в `{ code: "internal", message: "Внутренняя ошибка", retryable: false }`: текст такой ошибки не попадает в UI и плагины.
- `parseJsonAnswer(text)` читает JSON из ответа модели: как есть, из ```` ``` ```` блока, либо от первой `{` до последней `}` после `<think>`; если ничего не читается, возвращает `undefined`.

### Идемпотентность и доставка

- Повтор события возможен. Потребитель не должен предполагать exactly-once: `CoreEvent` — сигнал «обновить», а не журнал.
- Задание, которое завершилось ошибкой с признаком `retryable`, может уйти в `retry_wait` и выполниться снова. Поэтому методы коннектора и провайдера должны быть повторно вызываемыми.
- Контракт коннектора это гарантирует: повторное чтение с тем же курсором возвращает ту же страницу (раздел 6).
- `storage.set` перезаписывает значение по ключу. Последняя запись побеждает, поэтому не храните в нём счётчики без проверки версии.

## 5. Версия API и совместимость (DEV-03)

Текущая версия API хоста — `HOST_API_VERSION = "1.2.0"` (`packages/plugin-sdk/src/compat.ts`). Плагин объявляет поддерживаемый диапазон в `apiVersionRange`.

```ts
export type CompatibilityResult =
  | { ok: true }
  | { ok: false; reason: "invalid_range" | "unsupported_major" | "unsatisfied" };

export function checkCompatibility(range: string, host = HOST_API_VERSION): CompatibilityResult;
```

Причины отказа:

| `reason` | Когда | Пример (хост 1.0.0) |
|---|---|---|
| `invalid_range` | строка не является semver-диапазоном | `"not a range"` |
| `unsupported_major` | минимальная версия диапазона имеет другой major | `"^2.0.0"` |
| `unsatisfied` | major совпадает, но хост не попадает в диапазон | `"^1.1.0"` |

`checkCompatibility("^1.0.0")` возвращает `{ ok: true }`.

Хост проверяет диапазон при установке. Несовместимый плагин получает состояние `error` с кодом `incompatible_api` и `details.reason`, и не запускается. В демо диалог «Установить из папки (Демо)» показывает причину несовместимости и блокирует кнопку установки, поэтому `example.incompatible` не устанавливается. Если строка с `incompatible_api` всё же появится, экран плагинов покажет текст `error.incompatible_api`, а включить плагин нельзя.

Правило для авторов API: ломающее изменение меняет major-версию. Неизвестный major не запускается молча, а попадает в состояние `error`.

## 6. Контракт коннектора (`runConnectorContract`)

`runConnectorContract(plugin, fixture)` из `@second-brain/plugin-sdk/testing` добавляет в тесты набор проверок (`packages/plugin-sdk/src/testing/connector-contract.ts`):

1. Манифест валиден, совместим с хостом, объявляет `connector` и непустые `parserVersion` и `formats`.
2. `diagnose` для корня фикстуры возвращает `ok`, для отсутствующего корня — `not_found`.
3. `discover` возвращает сессии и читает файлы только в пределах первой строки плюс окно 1024.
4. Повторное чтение с тем же курсором возвращает ту же страницу.
5. Курсор в конце файла даёт пустую страницу с тем же курсором.
6. Неполная последняя строка не возвращается и не сдвигает курсор.
7. Файл короче курсора: возвращается issue `truncated`, чтение идёт с начала.

Вызывается так (из `examples/plugin-template/src/template.test.ts`):

```ts
import { createMemoryContext, runConnectorContract } from "@second-brain/plugin-sdk/testing";
import template from "./index";
import { FIXTURE_ROOT, fixtureFiles } from "./fixtures";

runConnectorContract(template, { root: FIXTURE_ROOT, files: fixtureFiles });
```

`createMemoryContext(pluginId, files)` возвращает `ctx` и `fs` в памяти, которые можно использовать в собственных тестах. Сетевой `fetch` в нём отключён. Тот же файл содержит тест, специфичный для шаблона: пропуск строки заголовка и `eventAt: null` для сообщения без `timestamp`.

## 7. Ограничения доверия (PLG-12)

- `declaredAccess` — декларация доступа, а не техническая изоляция. Electron показывает её при проверке папки до подтверждения установки; она не ограничивает возможности кода.
- Backend-код и UI-код плагина исполняются с доверием пользователя и не являются песочницей. `ctx.fs` предоставляет адаптер только для чтения, но сам JavaScript-код может обращаться к возможностям среды выполнения; `ctx.fetch` — обычный `fetch`.
- В безопасном режиме Electron не загружает внешние плагины; их установленные данные и настройки сохраняются.
- Нельзя обещать защиту от вредоносного локального плагина. Устанавливайте только код, который вы сами проверили.
- У каждого плагина собственная лицензия (поле `license`). Хост её не проверяет.

## 8. Страницы интерфейса (UIX-02, UIX-03)

- Страница доступна по маршруту `/p/<pluginId>`. Пункт меню строится из `uiPage.navLabel` и показывается только для включённого плагина.
- Компонент получает `UiPageProps`: `core` (тот же `CoreClient`, что и у приложения) и `pluginId`.
- В Electron внешний UI entry загружается как JavaScript-модуль с origin приложения. React и `@second-brain/ui` предоставляются хостом: импортируйте их как peer API, не включайте вторую копию React в плагин. `plugin-sdk` объявляет `react` как peer-зависимость.
- Ошибка рендера страницы перехватывается error boundary: появляется сообщение «Страница не отрисовалась», кнопка повтора и ссылка на экран плагинов. Меню и остальные экраны продолжают работать.
- Если плагин выключен, пункт меню исчезает. Открытая страница плагина переходит на «Состояние» с уведомлением.

## 9. Пробуем пример в демо

Демо собирает плагины из `apps/desktop/src/demo/plugins.ts`. Установочные кандидаты — `examples/plugin-template` и `examples/incompatible-plugin`; демонстрационный режим не устанавливает внешние папки.

1. Запустить демо: `npm install`, затем `npm run dev` (адрес `http://localhost:5173`).
2. Открыть «Плагины» → «Установить из папки (Демо)» и выбрать `example.json-sessions`. Диалог показывает заявленный доступ (`/home/demo/json-sessions`).
3. Включить плагин. После этого в меню появится пункт «Статистика» (страница из `StatsPage.tsx`).
4. Выбрать `example.incompatible`: диалог показывает причину несовместимости, а кнопка установки заблокирована.
5. Проверки и тесты: `npm run typecheck`, `npm test`. Контракт коннектора выполняется для шаблона в `template.test.ts`.

Отладка: логи плагина в консоли браузера с префиксом `[plugin:<id>]`. Ошибка активации видна в строке плагина на экране «Плагины»: текст берётся по коду ошибки.

Для проверяемой папки внешнего плагина соберите `examples/json-session-plugin` командой `npm run build -w @second-brain/example-json-session-plugin`. Результат в `dist` содержит манифест и prebuilt JavaScript entry-файлы. Backend entry должен быть самодостаточным и не полагаться на поиск пакетов из `node_modules`; UI может импортировать React и `@second-brain/ui`, предоставленные приложением.

## 10. Установка в Electron

- Собранные папки плагинов и их установка с явным подтверждением доверия.
- Внешняя UI-страница загружается с origin приложения и использует общие React и `@second-brain/ui`.
- Backend entry должен быть самодостаточным и не полагаться на поиск пакетов из `node_modules`.
- Плагины выполняются с доверием пользователя, а не в песочнице. Безопасный режим не загружает внешний код и сохраняет состояние плагинов.
