# Проба 2 (S2-0): prebuilt UI-плагины в упакованном Electron

Дата: 2026-11-12. Ветка: `stage2/s2-0-research`. Связано: SPEC §13.1 п. 2, UIX-02, UIX-03; `docs/sdk.md` §10.

**Итог.** Механизм A (import map и общие ESM-модули, которые отдаёт хост) работает в упакованной сборке. Все 8 проверок и отрицательный контроль (проверка 9) проходят в подряд идущих прогонах, последние — после последней правки. Плагин собран отдельно, установлен файлами в `userData`, загружен в дерево React хоста на маршруте `/p/<id>` под строгим CSP. Проба выполнена вне репозитория: `/tmp/claude-1001/s2-0/ui-plugin/` (`$TMPDIR/s2-0/ui-plugin/`). Результат проверок: `test/results.json` в той же папке.

## Вопрос

Как загрузить собранную страницу UI-плагина (без исходников и dev-сервера) в упакованном Electron на Linux так, чтобы плагин использовал общие React, react-dom, `@second-brain/ui` и `@second-brain/plugin-sdk` хоста, работал под строгим CSP, с собственным CSS и картинками, на маршруте `/p/<pluginId>`, а ошибка рендера плагина оставалась внутри error boundary (UIX-03).

## Окружение

| Компонент | Версия / значение |
|---|---|
| ОС | Linux 7.2.15-1-omarchy, sandbox песочницы: bubblewrap, без user namespaces, `chrome-sandbox` без root |
| Electron | 45.3.1 (из `process.versions` упакованного приложения: Chromium 156.0.8078.96, Node 24.22.2) |
| electron-builder | 26.18.0, цель `dir`, `asar: true`, `npmRebuild: false` |
| Сборка | Node v26.12.0; Vite 8.3.8 (rolldown 1.2.19); `@vitejs/plugin-react` 6.3.0; `@tailwindcss/vite` 4.3.5 (tailwindcss 4.3.5) |
| Рантайм-библиотеки | react 19.3.1, react-dom 19.3.1, react-router 8.5.1, zod 4.6.7, semver 7.8.6, sonner 2.0.8 (из `node_modules` репозитория, те же версии, что в lock) |
| Пакеты репозитория | `packages/ui` и `packages/plugin-sdk` из рабочей копии, без изменений |
| Проверка | playwright-core 1.65.0 (из `node_modules` репозитория), `_electron.launch` |
| Запуск | `--no-sandbox --ozone-platform=headless` (только в harness, см. «Не проверено») |

## Испробованные способы и результат

### A. Import map и общие ESM-модули хоста: работает

Хост собирается Vite с шестью входами `shared/*.js`: `react`, `react-jsx-runtime`, `react-dom`, `react-dom-client`, `ui` (`@second-brain/ui` плюс контекст хоста), `plugin-sdk`. Rolldown выносит модули React в общий чанк, и каждый `shared/*.js` реэкспортирует его. Браузер получает один экземпляр модуля, поэтому хук и контекст работают. Import map в `index.html` сопоставляет голые спецификаторы абсолютным путям `/shared/*.js`. Абсолютные пути нужны, потому что относительные URL на маршруте `/p/<id>` указывали бы не туда. Плагин собран в ES-модуль с шестью внешними импортами, CSS лежит отдельным файлом. Хост загружает `sb-plugin://<id>/index.js` через `import()` и добавляет `<link rel="stylesheet" crossorigin>` для CSS из `entries.uiStyles`.

Проблемы, найденные по пути. Все исправлены в пробе; в репозиторий ничего не вносилось.

1. `export * from "react"` даёт только `default`. Rolldown не раскрывает экспорты CommonJS-пакета, а React 19 поставляется как CJS. Исправление: `tools/gen-shared.mjs` пишет явные списки имён, прочитанные из установленного модуля. Значения те же функции, что у хоста.
2. Inline import map попадает под `script-src`, поэтому нужен хэш. Хэш считается в `closeBundle` по собранному `index.html`, а не по исходнику.
3. zod 4.6.7 при построении первой схемы проверяет `new Function` (`allowsEval`). CSP фиксирует нарушение `script-src eval`, даже если ошибка перехвачена. Исправление: `config({ jitless: true })` первым импортом (`host/src/zod-jitless.ts`). После этого нарушений нет.
4. `sonner@2.0.8` при импорте вставляет `<style>` (`__insertCSS` на уровне модуля), и `style-src-elem` его блокирует. Исправление: в `style-src` добавлены два хэша `sha256-…`, значения взяты из сообщений Chrome. Они привязаны к версии sonner. Вариант `'unsafe-inline'` только для стилей не проверялся.
5. Vite 8 в lib mode встраивает PNG 124 байта как `data:` даже при `assetsInlineLimit: 0` и при функции `() => false`. `?url` тоже встраивает. Работает `?no-inline`, файл выходит как `assets/logo.png`. `data:` в `img-src` не разрешён, поэтому встроенная картинка была бы заблокирована.
6. `parseManifest` (zod `z.object`) удаляет неизвестные ключи, поэтому `entries.uiStyles` пропадает. Проба читает путь к CSS из сырого JSON. Поле нужно добавить в `manifestSchema`.
7. Стиль не применялся: манифест указывал `style.css`, а файл собрался в `assets/style.css`. Это ошибка конфигурации пробы, не механизма (в логе видно 404). Исправлено.
8. Вызовы `evaluate` из Playwright идут по CDP и обходят CSP. `eval("1")` в них возвращал `no error`, а тот же вызов из модуля страницы даёт `EvalError`. Поэтому проверка CSP запускает eval из кода хоста при старте.
9. Headless Electron открывает окно 1×1 px. Harness задаёт `setBounds(1100×760)`. Код приложения не менялся.

Не проверено: вариант, при котором `script-src` содержит только `'self' sb-plugin:` без хэша import map. Считаю хэш обязательным по правилу CSP, но отдельной отрицательной проверки не делал.

### B. Глобальный реестр `window.__SB_SHARED__`: не пробовался

A работает, поэтому B не нужен.

## Рекомендуемый механизм

Схема: `app://host/` отдаёт файлы из `app.asar`, `sb-plugin://<id>/` отдаёт файлы из `userData/plugins/<id>/`. Обе схемы регистрируются как привилегированные до ready. Защита от обхода пути: декодирование до разбора, запрет `..`, `.`, пустых сегментов, `\`, NUL и абсолютных путей, проверка префикса, ID по regex, неизвестный ID даёт 404.

```js
// app/main.js (сокращено)
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: PRIVILEGES },        // PRIVILEGES: standard, secure, supportFetchAPI, corsEnabled
  { scheme: "sb-plugin", privileges: PRIVILEGES },
]);

// Путь декодируется до разбора, поэтому %2e%2e и %2f тоже видны.
function resolveUnder(root, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return { error: 400 }; }
  if (!decoded.startsWith("/")) return { error: 400 };
  const parts = decoded.slice(1).split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === ".." || /[\\\0]/.test(part)) return { error: 403 };
  }
  const file = path.join(root, ...parts);
  if (!file.startsWith(root + path.sep)) return { error: 403 };
  return { file };
}

async function servePlugin(request) {
  const url = new URL(request.url);
  if (!ID_RE.test(url.hostname)) return new Response("unknown plugin", { status: 404 });
  const { file, error } = resolveUnder(path.join(pluginsDir(), url.hostname), url.pathname);
  if (error) return new Response("forbidden", { status: error });
  return sendFile(file).catch(() => new Response("not found", { status: 404 }));
}

// app://host/...: путь без расширения (например /p/<id>) отдаёт index.html, чтобы работал reload.
async function serveApp(request) {
  const url = new URL(request.url);
  const root = rendererDir();
  const { file, error } = resolveUnder(root, url.pathname === "/" ? "/index.html" : url.pathname);
  if (error) return new Response("forbidden", { status: error });
  try { return await sendFile(file); } catch {
    if (path.extname(file) === "") return sendFile(path.join(root, "index.html"));
    return new Response("not found", { status: 404 });
  }
}

app.whenReady().then(() => {
  protocol.handle("app", serveApp);
  protocol.handle("sb-plugin", servePlugin);
  ipcMain.handle("plugins:list", listPlugins);
  new BrowserWindow({ webPreferences: {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true, nodeIntegration: false, sandbox: true,
  } }).loadURL("app://host/index.html");
});
```

`sendFile` выставляет `Content-Type` по расширению, `Access-Control-Allow-Origin: *` (модули идут между origin `app://` и `sb-plugin://`), `X-Content-Type-Options: nosniff` и `Cache-Control: no-store`.

CSP и import map (`host/index.html`; `'sha256-__IMPORTMAP_SHA256__'` заменяется при сборке, в проверенной сборке `sha256-oLpNCBllLqPbuZ5iSciLLzWH9cAi0RlriZua74aei2c=`):

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' sb-plugin: 'sha256-…import-map…'; style-src 'self' sb-plugin: 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=' 'sha256-StEaX+se6YS7pqjzrzMIA0KaX9zF/8zAhvQXZAe5epY='; img-src 'self' sb-plugin:; font-src 'self'; connect-src 'self' sb-plugin:; base-uri 'none'; object-src 'none'; frame-src 'none'" />
<script type="importmap">{"imports":{"react":"/shared/react.js","react/jsx-runtime":"/shared/react-jsx-runtime.js","react-dom":"/shared/react-dom.js","react-dom/client":"/shared/react-dom-client.js","@second-brain/ui":"/shared/ui.js","@second-brain/plugin-sdk":"/shared/plugin-sdk.js"}}</script>
```

Конфиг хоста (`host/vite.config.ts`, сокращено):

```ts
// Хэш import map считается по собранному index.html, а не по исходнику.
function importMapHash(): Plugin {
  return { name: "sb-importmap-hash", apply: "build", closeBundle() {
    const file = resolve(outDir, "index.html");
    const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(readFileSync(file, "utf8"))!;
    writeFileSync(file, readFileSync(file, "utf8").replace("__IMPORTMAP_SHA256__",
      createHash("sha256").update(map[1]).digest("base64")));
  } };
}
export default defineConfig({
  root: here,
  plugins: [react(), tailwindcss(), importMapHash()],
  build: {
    outDir, emptyOutDir: true, assetsInlineLimit: 0, modulePreload: false,
    rollupOptions: {
      input: {
        index: resolve(here, "index.html"),
        "shared/react": resolve(here, "src/shared/react.ts"),
        "shared/react-jsx-runtime": resolve(here, "src/shared/react-jsx-runtime.ts"),
        "shared/react-dom": resolve(here, "src/shared/react-dom.ts"),
        "shared/react-dom-client": resolve(here, "src/shared/react-dom-client.ts"),
        "shared/ui": resolve(here, "src/shared/ui.ts"),
        "shared/plugin-sdk": resolve(here, "src/shared/plugin-sdk.ts"),
      },
      output: { entryFileNames: "[name].js", chunkFileNames: "assets/[name]-[hash].js" },
      preserveEntrySignatures: "strict",
    },
  },
});
```

Общие входы. `src/shared/react.ts` генерирует `tools/gen-shared.mjs`: `import R from "react"; export default R; export const { Activity, Children, …, useState, … } = R;`. `src/shared/ui.ts`: `export * from "@second-brain/ui"; export * from "../host-context";` (здесь `SbHostContext`). `src/shared/plugin-sdk.ts`: `import "../zod-jitless"; export * from "@second-brain/plugin-sdk";`.

Конфиг плагина (`plugins/ok-probe/vite.config.ts`):

```ts
// plugins/externals.ts: export const PLUGIN_EXTERNALS = ["react", "react/jsx-runtime", "react-dom", "react-dom/client", "@second-brain/ui", "@second-brain/plugin-sdk"];
export default defineConfig({
  root: here,
  base: "./",                       // URL ассетов остаются относительными к sb-plugin://<id>/index.js
  plugins: [react()],
  build: {
    outDir: resolve(here, "../../out/ok-probe"), emptyOutDir: true, sourcemap: false,
    lib: {
      entry: resolve(here, "src/index.tsx"),
      formats: ["es"],
      fileName: () => "index.js",
      cssFileName: "style",         // в Vite 8 имя не применилось, см. assetFileNames
    },
    rollupOptions: {
      external: PLUGIN_EXTERNALS,
      output: { assetFileNames: "assets/[name][extname]" },
    },
  },
});
// src/index.tsx: import logo from "./logo.png?no-inline";  import "./style.css";
// export default definePlugin({ manifest, uiPage: { navLabel, Component } });
```

Полный код пробы лежит вне отчёта (`app/main.js` 121 строка, `build.sh`, `tools/`, `test/run-checks.mjs`); в отчёт вынесены только ключевые фрагменты.

## Результаты проверок

Прогон: `timeout 150 node test/run-checks.mjs` против `dist/linux-unpacked/s2-0-ui-plugin-probe`. Подряд идущие прогоны, все 9 PASS: проверки 1–8 для `ok-probe`, проверка 9 — отрицательный контроль с `dup-react`.

| № | Проверка | Результат | Доказательство |
|---|---|---|---|
| 1 | `/p/ok-probe` по клику в навигации и по reload | PASS | URL `app://host/p/ok-probe` до и после reload, текст «Плагин ok-probe на месте» |
| 2 | Один React: хук, контекст хоста, идентичность функций | PASS | `sameUseState`, `sameCreateElement`, `sameCreatePortal` = true; `React 19.3.1`; контекст хоста «host-context-ok / React 19.3.1»; клик → «Нажатий: 1»; `core.listPlugins()` стаба → 2 |
| 3 | Строгий CSP: нарушения и eval | PASS | Единственное нарушение: стартовая проба eval (`script-src`, `eval`), результат `EvalError`. Других нарушений в событиях и в консоли CSP нет |
| 4 | CSS плагина и картинка с `sb-plugin://` | PASS | `background` = `rgb(12, 90, 60)`, `border` = `rgb(255, 200, 0)`; `naturalWidth` = 32; `currentSrc` = `sb-plugin://ok-probe/assets/logo.png`; таблица стилей `sb-plugin://ok-probe/assets/style.css` |
| 5 | Нет dev-сервера и http(s) | PASS | 38 записей (события `request` страницы и resource timing); схемы: `app`, `sb-plugin`; http(s) и ws: нет |
| 6 | Обход пути на `sb-plugin://` | PASS | 12 вариантов, все отказ. 403: закодированные `..`, `%2f`, `%5c`, `//`, NUL, соседний плагин. 404: нормализованный браузером `../` (уходит в `/secret.txt` внутри плагина), двойное кодирование, неизвестный ID; хост `%2e%2e` → 404 «unknown plugin». Контроль: `plugin.json` → 200. Утечек секрета 0 |
| 7 | Ошибка рендера в boundary (UIX-03) | PASS | `crash-probe` → «Страница плагина не отрисовалась. Меню доступно.»; пункт «Статус» на месте; `/status` работает; `ok-probe` после падения работает |
| 8 | Плагины в userData, код хоста в asar, без путей репозитория | PASS | `userData` = `cfg/s2-0-ui-plugin-probe`; `getAppPath()` = `…/resources/app.asar`; текст плагина не найден в asar; путей `/home/` в 28 артефактах (out, app, asar) 0; `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`; в мире страницы `require`/`process` = `undefined`. Установка: `cpSync(out/<id>, userData/plugins/<id>)` |
| 9 | Отрицательный контроль: плагин с собственным React (`dup-react`) | PASS | `sameUseState` = false, `sameCreateElement` = false (`__SB_PROBE_DUP__`); в плагине `TypeError: Cannot read properties of null (reading 'useState')`; хост показывает «Страница плагина не отрисовалась. Меню доступно.», пункт «Статус» работает после падения |

Размеры: `plugins/ok-probe/index.js` 2.1 КБ (React и `@second-brain/ui` не встроены, это внешние импорты), `assets/style.css` 120 Б, `assets/logo.png` 124 Б.

Отрицательный контроль (проверка 9): `dup-react` собран с собственным React 19.3.1, внешние только `@second-brain/plugin-sdk` (`out/dup-react/index.js` 45.5 КБ). Проверка идентичности даёт `false`, хук падает внутри boundary, хост работает дальше. Для сборки нужен `define: { "process.env.NODE_ENV": "production" }`: без него загрузка падает с `ReferenceError: process is not defined`, и хост показывает состояние «Плагин недоступен», а не boundary.

## Что должен делать автор плагина

1. Сборка Vite library mode: `formats: ["es"]`, `base: "./"`, `fileName: () => "index.js"`, `external` = `PLUGIN_EXTERNALS` (шесть имён выше), `assetFileNames: "assets/[name][extname]"`.
2. Картинки импортировать с `?no-inline`. Без этого Vite 8 может выдать `data:`, который CSP блокирует.
3. Запрещено: `eval` и `new Function`, inline-скрипты, `<style>` с inline-текстом (CSP его блокирует, если хэша нет), `data:`-ресурсы, `http(s)`-запросы. Стили — файлом сборки.
4. Экспорт по умолчанию: `export default definePlugin({ manifest, uiPage: { navLabel, Component } })`. Хост передаёт `core` (CoreClient) и `pluginId`.
5. Манифест (`plugin.json`): поля `PluginManifest` (`id`, `name`, `version`, `apiVersionRange`, `description`, `author`, `license`, `capabilities: ["ui-page"]`) и `entries: { ui: "index.js", uiStyles: "assets/style.css" }`. `uiStyles` нужно добавить в `manifestSchema`, иначе zod его удаляет.
6. Не бандлить React, react-dom, `@second-brain/ui`, `@second-brain/plugin-sdk`. Версия React задаётся хостом (19.3.x). Плагин с собственным React ломается (проверка 9): хуки падают с `TypeError` внутри boundary, контекст хоста не виден. Если всё же бандлить React, нужен `define` для `process.env.NODE_ENV`.
7. Не использовать Node/Electron API: в мире страницы их нет.

## Влияние на SDK и SPEC

Предлагаемые правки (не внесены в репозиторий):

1. **SPEC UIX-02** (строка 299): добавить способ загрузки. «Prebuilt ES-модуль грузится из `sb-plugin://<id>/` (файлы в `userData/plugins/<id>/`). Хост через import map отдаёт `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@second-brain/ui`, `@second-brain/plugin-sdk` как общие модули; версии хоста фиксированы; плагин не бандлит эти пакеты. CSP хоста: `script-src 'self' sb-plugin:` с хэшем import map, без `unsafe-eval` и `unsafe-inline`.»
2. **SPEC §13.1 п. 2** (строка 457): отметить результат и ссылку на этот отчёт.
3. **docs/sdk.md §10** (строки 378–382): заменить «Способ загрузки проверяется до фиксации SDK» описанием механизма A и ссылкой на авторский контракт (список внешних модулей, сборка, `?no-inline`, `entries.uiStyles`).
4. **packages/plugin-sdk**: в `manifestSchema` добавить `entries.uiStyles` (optional string). В начало `src/index.ts` поставить `import "./zod-jitless"` с `config({ jitless: true })`: без этого zod даёт нарушение CSP при первой схеме.
5. **packages/ui**: `sonner` вставляет `<style>` при импорте, `DetailsCard` вставляет `<style>` в shadow root при монтировании. Варианты: вынести CSS в статический файл сборки (предпочтительно) или держать хэши в CSP хоста. Отдельная задача; в пробе монтирован только `Card`/`Button`, `DetailsCard` не проверен.
6. **SPEC §16 (риски)**, новые строки:
   - «CSP блокирует runtime-стили ui-kit (sonner, DetailsCard)» → хэши или статический CSS; тест CSP в e2e.
   - «zod JIT-проба даёт нарушение CSP» → `jitless` до первой схемы.
   - «React поставляется как CJS, `export *` даёт только default» → явные списки имён, тест списка экспортов, пин Vite.
   - «Vite встраивает мелкие ассеты как `data:`» → `?no-inline`.
   - «Playwright `evaluate` обходит CSP» → CSP-проверки запускать кодом страницы.
   - «Chromium sandbox в CI выключен» → не отключать в сборке; `--no-sandbox` только в harness.
7. **SPEC NFR (безопасность)**: правило для `sb-plugin://`: только файлы под `userData/plugins/<id>/`, отказ при `..`, `%2e`, `%2f`, `\`, NUL, абсолютном пути, неизвестном ID; симлинки внутри папки плагина установщик должен отклонять (в пробе не проверено).

## Воспроизведение

Окружение (из пробы 4, с добавлением `ELECTRON_BUILDER_CACHE` и `XDG_CACHE_HOME`):

```bash
export TMPDIR=/tmp/claude-1001 npm_config_cache="$TMPDIR/npm-cache" npm_config_update_notifier=false
export electron_config_cache="$TMPDIR/electron-cache" ELECTRON_CACHE="$TMPDIR/electron-cache"
export XDG_CACHE_HOME="$TMPDIR/xdg-cache" ELECTRON_BUILDER_CACHE="$TMPDIR/electron-builder-cache"
export NODE_USE_ENV_PROXY=1 CSC_IDENTITY_AUTO_DISCOVERY=false
S="$TMPDIR/s2-0/ui-plugin"
REPO=<путь к репозиторию>                  # корень клона second-brain
ln -sfn "$REPO/node_modules" "$S/node_modules"   # только чтение репозитория
cd "$S/build" && npm install && node node_modules/electron/install.js     # electron 45.3.1, electron-builder 26.18.0
cd "$S" && sh build.sh     # shared-входы, host, плагины, npx electron-builder --linux dir (нужен github.com в allowlist)
cd "$S" && timeout 150 node test/run-checks.mjs    # результат: test/results.json, скрин test/plugin-page.png
```

Запуск вручную: `XDG_CONFIG_HOME=$S/cfg $S/dist/linux-unpacked/s2-0-ui-plugin-probe --no-sandbox --ozone-platform=headless`.

Файлы: `app/main.js`, `app/preload.js`, `host/` (Vite, `src/shared/*.ts`, `src/zod-jitless.ts`, `src/plugin-page.tsx`), `plugins/ok-probe/`, `plugins/crash-probe/`, `plugins/dup-react/` (отрицательный контроль), `plugins/externals.ts`, `tools/gen-shared.mjs`, `tools/gen-png.mjs`, `build.sh`, `test/run-checks.mjs`, `test/results.json`.

## Не проверено

- Windows и macOS: не проверено. Пути и разбор `sb-plugin://` на этих ОС не тестировались.
- Chromium sandbox в упакованной сборке: не проверено. Harness запускает с `--no-sandbox`, в песочнице нет root-владельца `chrome-sandbox`. Проверено только `sandbox: true` в `webPreferences` (через `getLastWebPreferences`).
- Реальный дисплей: не проверено (headless; окно 1×1 задаётся `setBounds` в harness).
- Реальный dashboard-плагин не собирался. Использован минимальный `ok-probe` (хук, контекст, CSS, картинка), что допускается заданием. `core` стаб, отдаёт канонические данные.
- AppImage не собирался, только `dir`.
- Dev-режим и HMR не проверялись. CSP для dev-сервера (`ws:`/`http:` в `connect-src`) не проверялся.
- Установка, обновление и удаление плагина: только копирование папки. Обновление без кэша (`no-store`) не проверялось.
- CORS: `Access-Control-Allow-Origin: *` и `corsEnabled` установлены, но без них не тестировались.
- Хэши `sonner` (два) привязаны к версии 2.0.8; при обновлении проверка CSP их поймает, но автоматического пересчёта нет.
- `DetailsCard` (`<style>` в shadow root) не монтировался, поэтому его CSP-поведение не проверено.
- «Приложение работает без доступа к репозиторию»: проверено статически (нет путей `/home/` в артефактах; код рантайма читает только `app.asar` и `userData`). Отдельного эксперимента в изолированной среде не делал.
- Симлинки внутри папки плагина: `resolveUnder` не разворачивает `realpath`, защиты от симлинка нет.
- Обход пути: 12 вариантов, не полный аудит. Отрицательный контроль (проверка 9) — один вариант дубликата React; другие классы ошибок (например, дубликат react-dom без React) не проверялись.
- Производительность и память: не измерялись. `jitless` zod может стоить скорости разбора; не замерено.
- Сообщение Chrome «Refused to evaluate» в консоли Playwright не появилось. Доказательство для проверки 3 — событие `securitypolicyviolation`.
- Состояние репозитория: `git status` (без записи индекса) не показывает изменений в отслеживаемых файлах. Из-за параллельной работы HEAD сдвинулся на `ecfe53f`; коммиты и индекс я не трогал.
