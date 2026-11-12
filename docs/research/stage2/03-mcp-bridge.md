# 03. MCP bridge в упакованном Electron (Linux): запуск, канал к host, поведение без приложения

Статус: частично, с реальным прогоном. Прогон пользователя вне песочницы (Arch/Omarchy, настоящий Unix socket и настоящий single-instance lock, Chromium sandbox работает без `--no-sandbox`, stamp 20261112-153345):
- вариант B прошёл проверки 1–7;
- вариант A прошёл 2–7, проверку 1 не прошёл: bridge держал Chromium-кэш `cache.db` и `cache.db-wal` в профиле по умолчанию `~/.config/second-brain-spike`.

Исправление: у bridge теперь собственный временный профиль по PID, файлов под профилем приложения он не открывает (проверено в песочнице без сокета, см. «Изоляция профиля»). Исправленный A на настоящем сокете не перепроверен. Строгий критерий проверки 1 («ни одного `.db`/`.sqlite` у bridge») для A по-прежнему не выполняется: Chromium держит собственную SQLite-базу кэша в собственном профиле bridge. Это решение владельца продукта (см. «Рекомендация»).

Проба лежит в `/tmp/claude-1001/s2-0/mcp/` (то есть `$TMPDIR/s2-0/mcp/`). Сырые результаты: `runs/checks-A-outside.json`, `runs/checks-B-outside.json`, `runs/checks-AppImage-outside.json` (прогон пользователя), `runs/iso-before.json`, `runs/iso-after-final2.json` (изоляция в песочнице).

## Вопрос

Может ли MCP-клиент запустить stdio bridge из упакованного приложения, и говорит ли bridge с единственным уже запущенным core host по локальному каналу, доступному только текущему пользователю, не открывая БД (SPEC §13.1 п. 3; MCP-01..07; §6.2)? Что видит клиент, если приложение не запущено или завершилось во время сессии? Сравниваются два варианта: A (флаг того же бинарника) и B (`ELECTRON_RUN_AS_NODE=1`).

## Окружение

| Компонент | Значение |
| --- | --- |
| Electron | 45.3.1; внутри бинарника Chromium 156.0.8078.96, Node 24.22.2, V8 15.6 |
| electron-builder | 26.18.0 (`@electron/fuses` 1.8.0 как транзитивная зависимость) |
| MCP SDK | `@modelcontextprotocol/sdk` 1.32.2: dist-tag `latest` в npm на 2026-11-12, опубликован 2026-10-23 (старше двух недель) |
| Node вне приложения | 26.12.0 (только harness) |
| ОС, прогон пользователя | Arch/Omarchy (Linux 7.2.15-1-omarchy), пользовательская Wayland-сессия, Chromium sandbox работает без `--no-sandbox` |
| ОС, песочница | Linux 7.2.15-1-omarchy, x64; bash-инструмент: seccomp (`Seccomp: 2`), запись только в `$TMPDIR`; `/dev/fuse` нет, `fusermount3` есть; `/run/user/1001` и `/tmp` (при отсутствии `TMPDIR`) только для чтения |
| Сборки | `dist/linux-unpacked/` (бинарник 234,5 МБ); `dist/second-brain-spike-0.0.0.AppImage` (128 МБ). Пересобраны после исправления профиля варианта A. Прогон пользователя шёл на сборке до исправления |
| Конфиг сборки | `asar: true`, `npmRebuild: false`, `directories.app: app`, `productName: second-brain-spike` |

Ограничения песочницы:

- AF_UNIX-сокеты запрещены (`socket(AF_UNIX)` даёт EPERM). Это среда, а не продукт. Поэтому настоящий канал и настоящий lock проверяет только прогон вне песочницы.
- `/run/user/1001` read-only. В TEST-ONLY режиме host и bridge используют общий `XDG_RUNTIME_DIR` внутри `runs/`.
- `/tmp` read-only, если не задан `TMPDIR`. Bridge варианта A создаёт временный профиль в temp-каталоге; в песочнице `TMPDIR` задаётся в harness (`RAW_TMPDIR`, `TMPDIR` для TEST-ONLY), на машине пользователя `/tmp` записываем.
- Chromium sandbox в песочнице не работает, поэтому там используется `--no-sandbox` в тестовых командах. Продуктовые команды его не содержат.
- Конфиги Claude Code и Codex не трогались, их CLI не запускались.

## Варианты запуска bridge

Измерения первой части (исходные): окружение SDK по умолчанию (`getDefaultEnvironment`): `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER`, без `DISPLAY`, `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR` и `TMPDIR`. «Старт» — от spawn до ответа на `tools/list` после `initialize`. Медиана из 5 запусков. Сырые данные: `runs/raw-*.json`. Точные замеры до и после изоляции профиля A — в разделе «Изоляция профиля варианта A».

| Параметр | A: `<app> --mcp-bridge --ozone-platform=headless` (+ `--no-sandbox` в песочнице) | B: `ELECTRON_RUN_AS_NODE=1 <app> <asar>/bridge.js` |
| --- | --- | --- |
| Старт до `tools/list`, медиана (диапазон), исходный замер | 135 мс (131–159) | 117 мс (114–132) |
| То же с `DISPLAY` и `WAYLAND_DISPLAY` | 135 мс | 121 мс |
| RSS главного процесса, исходный замер | 141 МБ | 122 МБ |
| RSS дерева процессов, исходный замер | 271 МБ, 4 процесса | 122 МБ, 1 процесс |
| Без дисплея (окружение SDK) | работает, если есть `--ozone-platform=headless` | работает |
| Без `--ozone-platform=headless` | выход с кодом 1: `Failed to connect to Wayland display`. В песочнице причина EPERM на AF_UNIX; на машине без дисплея не проверено | флаг не нужен |
| Без `--no-sandbox` (в песочнице) | FATAL SUID sandbox, SIGTRAP | не нужен: Chromium не инициализируется |
| Переключатели из JS (`app.commandLine.appendSwitch`) | не помогают: `no-sandbox` в JS не влияет на SUID-проверку, `ozone-platform` в JS не влияет на выбор платформы | не применимо |
| stdout (5 запусков) | 2 строки, все JSON-RPC 2.0, посторонних 0 | 2 строки, посторонних 0 |
| Chromium-логи | только в stderr | не появляются |
| Профиль Chromium | собственный временный профиль по PID (см. «Изоляция профиля»); до исправления — профиль по умолчанию, совпадающий с профилем приложения | не создаётся: Chromium не запускается |
| Fuses | не требуют изменений | требуют `RunAsNode=Enabled` (electron-builder оставляет включённым по умолчанию) |
| Безопасность | тот же бинарник; bridge не открывает окна и не берёт lock; нужен работающий Chromium sandbox | при `ELECTRON_RUN_AS_NODE=1` любой процесс пользователя получает Node-рантайм под именем приложения |
| AppImage | A: FUSE-режим на машине пользователя: stdout чист, 1215 мс; extract-and-run ломает stdout. B через AppImage в песочнице не работает: AppRun вставляет `--no-sandbox` (потому что `unshare -Ur true` падает), Node отвечает `bad option`, код 9. Через распакованный бинарник с фиксированным `-e` работает: 5/5, медиана 148 мс (127–178) | см. «AppImage» ниже |

Проверка fuses. `electron-fuses read` на собранном бинарнике показывает `RunAsNode is Enabled`, `OnlyLoadAppFromAsar` и `EnableEmbeddedAsarIntegrityValidation` выключены. На копии с `RunAsNode=off` (синтаксис `key=off`) переменная `ELECTRON_RUN_AS_NODE=1` игнорируется: бинарник стартует как GUI и падает на SUID sandbox (код 133), `bridge.js` не выполняется. Значит, вариант B несовместим с усиленным профилем fuses. Вариант A от fuses не зависит.

AppImage:

- FUSE-режим (машина пользователя, без `APPIMAGE_EXTRACT_AND_RUN`): stdout чист (2 строки JSON-RPC, 0 посторонних), медиана старта 1215 мс (1197–1237), 6 инструментов. Переменная `APPIMAGE` видна процессам дерева bridge: её значение — путь к файлу `.AppImage`. `APPDIR` указывает на точку монтирования FUSE. Это подтверждает вариант конфигурации с путём к `.AppImage`.
- Extract-and-run (`APPIMAGE_EXTRACT_AND_RUN=1`, в песочнице, без FUSE): runtime печатает в stdout список извлечённых файлов (107 строк), JSON-RPC приклеен к последней строке, handshake не завершается. Режим нельзя использовать как stdio-команду.
- Без FUSE и без флага extract-and-run runtime выходит с кодом 127 и печатает в stdout «Cannot mount AppImage, please check your FUSE setup.». Сообщения runtime тоже идут в stdout.
- B через AppImage (`harness/b-appimage.mjs appimage`, песочница): AppRun добавляет `--no-sandbox` перед пользовательскими аргументами, если `unshare -Ur true` падает (здесь падает, EPERM). Node не принимает флаг (`bad option: --no-sandbox`, код 9), файл-проба не создаётся, bridge не запускается. Это ограничение AppRun в песочнице, а не `ELECTRON_RUN_AS_NODE`. Через `AppImage --appimage-extract` и прямой запуск бинарника (`harness/b-appimage.mjs extracted`) фиксированная команда `-e "require(require('path').join(require('path').dirname(process.execPath),'resources/app.asar/bridge.js')).run()"` поднимает bridge без знания точки монтирования: 5/5, `tools/list` за 148 мс (127–178), код выхода 0, `process.execPath` указывает на распакованный каталог.

Флаги bridge A. `--mcp-bridge` обязателен. `--ozone-platform=headless` нужен без дисплея и не выставляется из JS, потому что Ozone выбирается до `main.js`. `--no-sandbox` нужен только там, где Chromium sandbox не работает. Флаги находятся в команде клиента.

## Изоляция профиля варианта A

### Находка прогона пользователя

Проверка 1 для A не прошла. Bridge держал открытыми `…/.config/second-brain-spike/GPUPersistentCache/GPUCache/<hash>/cache.db` и `cache.db-wal`. Это Chromium-кэш GPU в профиле по умолчанию (`XDG_CONFIG_HOME` не задан в окружении SDK, поэтому путь `$HOME/.config/second-brain-spike`). Проверка 1 смотрела на главный PID bridge. Путь совпадает с профилем приложения, если приложение запущено без `--user-data-dir` (в прогоне GUI использовал `--user-data-dir`, поэтому коллизии с ним в этом прогоне не было, но продуктовая GUI с профилем по умолчанию столкнулась бы с ним).

### Причина

При старте Chromium в профиле создаёт SQLite-кэш GPU (`GPUPersistentCache/GPUCache/<hash>/cache.db`, `-wal`, `cache.journal`), даже если окно не создано и GPU не используется. Проверено: `--disable-gpu`, `--disable-gpu-shader-disk-cache`, `--disable-gpu-program-cache`, `--disable-gpu-compositing --disable-software-rasterizer` и их комбинация файл не убирают. Кэш создаёт браузерная часть, а не процесс GPU.

### Исправление

`app/main.js`, ветка `--mcp-bridge`, до `ready`:

- профиль `userData` и `sessionData` = `<temp>/second-brain-bridge-<pid>`, где `<temp>` = `app.getPath('temp')`;
- `app.disableHardwareAcceleration()`;
- при старте bridge удаляются каталоги `second-brain-bridge-<pid>` тех PID, которых уже нет (`process.kill(pid, 0)`, EPERM считается живым);
- если профиль создать нельзя, bridge пишет причину в stderr и выходит с кодом 1, а не подставляет профиль приложения и не виснет;
- `bridge.js`: `run()` без параметров, на конце stdin — `process.exit(0)`, как раньше.

### Выбор каталога профиля

Выбран временный каталог по PID, а не фиксированный `<userData>-bridge`. Причина: профиль содержит SQLite-базу Chromium (см. «Причина»). Два bridge на одном фиксированном каталоге открыли бы один SQLite-файл двумя процессами, и понадобился бы собственный lock. Каталог по PID изолирует без lock: у каждого живого bridge свой каталог.

Уборка выполняется при следующем старте bridge, а не при выходе. Удаление в exit-хуке было проверено и не работает: Chromium пишет `Local State` уже после JS-выхода, и каталог возвращается (5 из 5 каталогов). Уборка по мёртвым PID race-free: живой PID свой каталог не теряет. SIGKILL bridge тоже оставляет каталог до следующего старта (логически; на практике не проверено). Диагностика: после 5 прогонов остался один каталог (последнего прогона), после ещё одного старта — один (своего): предыдущие удалены.

Отброшено: `app.quit()` на конце stdin. Работало (5 из 5 с кодом 0), но уборка по PID уже не требует выхода Electron через quit. Чтобы не менять выход без причины, оставлен `process.exit(0)`.

### Проверка в песочнице без сокета

`harness/raw.mjs A-flags --runs 5`, `HOME` в песочнице, `RAW_TMPDIR` (writable temp, см. «Ограничения»). Сокет не используется; это проверка одного bridge.

| Параметр | До исправления (`iso-before.json`) | После исправления (`iso-after-final2.json`) |
| --- | --- | --- |
| Файлы дерева bridge под профилем приложения (`$HOME/.config/second-brain-spike`) | 2: `cache.db`, `cache.db-wal` | 0 |
| Что bridge создаёт в профиле приложения | `Local State`, `Crashpad/client_id`, GPU-кэш | ничего (каталог приложения не создаётся) |
| DB-файлы дерева bridge | 2, в профиле приложения | 2, в собственном профиле `<temp>/second-brain-bridge-<pid>` |
| Старт до `tools/list`, медиана (5) | 162 мс (158–187) | 163 мс (147–176) |
| RSS главного процесса | 140308 КБ | 140728 КБ |
| RSS дерева, процессов | 313056 КБ, 5 | 318192 КБ, 5 |
| stdout | 2 строки JSON-RPC, 0 посторонних | то же |

Разница по старту и RSS находится в пределах разброса этой песочницы (147–187 мс). Исходный замер (135 мс) сделан другим прогоном.

Дополнительно (в песочнице): два bridge одновременно отвечают, stdout чист, каждый получает свой `<temp>/second-brain-bridge-<pid>`, код выхода 0. Bridge без writable temp-каталога выходит с кодом 1 и сообщением `no private profile dir … not starting` (проверено).

Строгий критерий «ни одного `.db`/`.sqlite` у bridge» не выполнен: DB Chromium остаётся в собственном профиле bridge. Данные приложения и core-DB bridge не касаются.

## Канал bridge ↔ host

Реализация: `app/channel.js`, `app/host.js`, `app/bridge.js`.

Продуктовый канал — UNIX-сокет (рекомендуется, в коде не меняется):

- Путь: `$XDG_RUNTIME_DIR/second-brain/host.sock` (в спайке `second-brain-spike`).
- Выбор каталога одинаков для host и bridge (`socketDir`): 1) `XDG_RUNTIME_DIR`; 2) `/run/user/<uid>`, если существует; 3) `os.tmpdir()/second-brain-<uid>`. Пункт 2 добавлен сверх ТЗ. SDK передаёт spawn-процессу только шесть переменных, поэтому bridge без пункта 2 пришёл бы в другой каталог, чем host. Факт следует из кода `@modelcontextprotocol/sdk` 1.32.2 (`dist/esm/client/stdio.js`, `DEFAULT_INHERITED_ENV_VARS`).
- Права (проверено прогоном пользователя): каталог 0700, сокет 0600, владелец текущий. Существующий каталог с другим владельцем, режимом не 0700 или симлинк — отказ (`ensureSocketDir`).
- Stale-сокет. При старте host делает connect-probe: `ECONNREFUSED` значит, что endpoint остался от упавшего host, и он удаляется. Живой host — второй host не стартует. Прочие ошибки probe — не stale, host не стартует. Проверено прогоном пользователя (`stale_removed=true`).
- Жизненный цикл. Host — `utilityProcess` из main. При полном выходе main шлёт `stop`, host удаляет сокет и завершается. Если host не ответил за 3 с, main вызывает `kill`.
- Формат. NDJSON, одно соединение на запрос. Запрос: `{"id","method","params"}`. Ответ: `{"id","result"}` или `{"id","error":{"code","message"}}`. Методы: `call` (`params.name` из шести `MCP_TOOLS`, `params.args`) и `ping` (только идентификатор хоста). Прочие методы отклоняются как `unknown_method`; прочие имена как `unknown_tool`; битый JSON и не-объект как `bad_request`. Лимит строки 1 МиБ. Таймаут 3 с на соединение и ответ, при превышении `core_timeout`.
- Ошибки соединения. `ENOENT`, `ECONNREFUSED`, `ECONNRESET`, `EPIPE` и закрытие без ответа дают `core_unavailable` с текстом «Second Brain не запущен. Откройте приложение и повторите запрос.» (тот же текст, что в `callMcpTool`, `packages/core/src/mcp/tools.ts`). Прочие ошибки отдаются сырым текстом. Рекомендация: клиенту общий текст, сырой текст в лог.
- Почему `ECONNRESET` тоже «не запущено». В одном прогоне TEST-ONLY проверки 5 первый вызов сразу после SIGKILL (через 4 мс) получил `ECONNRESET`, в других прогонах — `ECONNREFUSED`. В одном диагностическом прогоне connect прошёл уже после перехода процесса в состояние Z, владельцев слушающего сокета в `/proc` не нашлось. Вероятная причина — задержка освобождения слушающего сокета в ядре. Не выяснено. Поэтому reset и закрытие без ответа трактуются как «хост ушёл».
- Windows named pipes: не проверено.

TEST-ONLY режим (`SB_SPIKE_CHANNEL=tcp`). Существует только для предпроверки логики в песочнице, где AF_UNIX запрещён. Это не продуктовая опция:

- host слушает `127.0.0.1` на порту 0 и пишет `{port, token}` в `host.tcp` (0600); токен — 16 случайных байт на запуск;
- каждый запрос несёт поле `token`; без правильного токена ответ `unauthorized`;
- bridge читает `host.tcp` при каждом запросе; файла нет — `core_unavailable`;
- GUI в этом режиме пропускает single-instance lock (`app/main.js`), потому что Chromium ProcessSingleton требует AF_UNIX;
- `harness/checks.mjs` переводит host и bridge на общий `XDG_RUNTIME_DIR` и `TMPDIR` внутри `runs/` (обход read-only каталогов только в песочнице).

## Результаты проверок

### Прогон пользователя вне песочницы (stamp 20261112-153345)

Настоящий Unix socket, настоящий lock, Chromium sandbox без `--no-sandbox`. Сборка до исправления профиля A. Проверка 1 в этом прогоне смотрела только главный PID bridge; после исправления она смотрит на всё дерево (см. ниже).

| № | Проверка | A (`--mcp-bridge`), сборка до исправления | B (`ELECTRON_RUN_AS_NODE`) | Доказательство |
| --- | --- | --- | --- | --- |
| 1 | Приложение запущено: `listTools` = 6, `search` с instanceId и PID хоста, bridge без `.db`/`.sqlite` | FAIL: bridge держит `cache.db` и `cache.db-wal` в профиле `…/.config/second-brain-spike`. host держит `core.db`. Каталог 0700, файл 0600 | PASS: у bridge нет файлов БД, host держит `core.db`. Каталог 0700, сокет 0600 | `checks-A-outside.json`, `checks-B-outside.json` |
| 2 | Два bridge одновременно видят один host | PASS | PASS | одинаковый instanceId |
| 3 | Приложение не запущено | PASS: `core_unavailable`, 7 мс | PASS: `core_unavailable`, 3 мс | `msToErrorAtClient` |
| 4 | Выход во время сессии, затем запуск без перезапуска bridge | PASS: ошибка за 2 мс; quit с кодом 0 | PASS: ошибка за 2 мс; quit с кодом 0 | `quitStop` |
| 5 | SIGKILL host: stale-сокет, ошибка за время, обработка при старте | PASS: ошибка за 4 мс; stale удалён при старте | PASS: ошибка за 4 мс; stale удалён при старте | `msToErrorAfterKill`, `staleHandledOnNextStart` |
| 6 | Права: каталог 0700, сокет 0600, владелец, fallback отклоняет 0777 | PASS (`unit.mjs` PASS) | PASS (`unit.mjs` PASS) | `dirMode`, `channelFileMode` |
| 7 | Только шесть read-инструментов; неизвестный метод отклонён | PASS: 4 отказа | PASS: 4 отказа | `hostRejects` |

Chromium sandbox: запустился без `--no-sandbox` (в обоих JSON `noSandbox: false`, `guiSandboxFatal: false`). Перезапуска с `--no-sandbox` не потребовалось.

AppImage, FUSE-режим (сборка до исправления профиля A, но bridge-путь для stdout и APPIMAGE тот же): 5/5, stdout чист (2 строки, 0 посторонних), медиана 1215 мс (1215, 1197, 1237, 1197, 1218), 6 инструментов. RSS главного процесса 133 МБ, дерева 262 МБ (6 процессов). `APPIMAGE` видна 2 процессам из 6, значение — путь к `dist/second-brain-spike-0.0.0.AppImage`. `APPDIR` — точка монтирования под `runs/outside-tmp/.mount_*`. Уборка после прогона проверена пользователем: сокетного каталога, FUSE-монтирований и процессов не осталось.

### TEST-ONLY TCP-предпроверка (песочница, после исправления профиля A)

Не продуктовый канал; только логика протокола. Результаты: `runs/tcp-A-after-iso.json`, `runs/tcp-B-after-iso.json`.

| № | A | B |
| --- | --- | --- |
| 1 | FAIL по строгому критерию: DB Chromium в дереве bridge (`cache.db`, `cache.db-wal`) | PASS: DB-файлов в дереве нет |
| 2–7 | PASS | PASS |

Проверка 1 раньше смотрела только главный PID; сейчас смотрит на главный PID и всех потомков. Поэтому A в этой проверке падает именно по DB Chromium в собственном профиле, что соответствует прогону пользователя.

### Прочие проверки

| Проверка | Результат | Доказательство |
| --- | --- | --- |
| Чистота stdout, A и B | Проверено | 2 строки JSON-RPC, посторонних 0 |
| Работа без дисплея, A и B | Проверено | Окружение без `DISPLAY`/`WAYLAND_DISPLAY`: оба отвечают. A с `--ozone-platform=headless` |
| Fuses и B | Проверено | `RunAsNode=off` → `ELECTRON_RUN_AS_NODE` игнорируется (код 133) |
| Изоляция профиля A, fd-проба | Проверено в песочнице | Таблица «Изоляция профиля варианта A» |
| AppImage extract-and-run | Не соответствует | 107 строк листинга до JSON-RPC |

## Поведение при остановленном приложении

| Ситуация | Что видит MCP-клиент (рекомендуемое поведение) | Статус |
| --- | --- | --- |
| Приложение не запущено при старте bridge | `initialize` проходит; `tools/list` возвращает 6 инструментов; каждый `tools/call` возвращает результат с `isError: true` и текстом «Second Brain не запущен. Откройте приложение и повторите запрос.» | Прогон пользователя: PASS (A 7 мс, B 3 мс) |
| Полный выход во время сессии | Следующий вызов получает ту же ошибку (2 мс); bridge не завершается, сессия жива | Прогон пользователя: PASS |
| Приложение запущено снова | Следующий вызов успешен без перезапуска bridge, `instanceId` новый | Прогон пользователя: PASS (проверка 4) |
| Закрытие окна (трей) | Host продолжает работать: `window-all-closed` ничего не делает | По коду; трей не тестировался |
| Аварийный выход host (SIGKILL) | Та же ошибка (4 мс); следующий старт удаляет stale-endpoint | Прогон пользователя: PASS (проверка 5) |

Почему ошибка инструмента, а не провал старта. Если bridge не отвечает на `initialize`, клиент покажет общий сбой сервера без текста, инструменты пропадут, и модель не сможет объяснить пользователю, что делать. Ответ с ошибкой инструмента сохраняет текст и позволяет модели подсказать: «запустите Second Brain».

Текст сообщения: «Second Brain не запущен. Откройте приложение и повторите запрос.» (тот же, что уже есть в `callMcpTool` при `client === null`).

Bridge не запускает GUI: по коду ветка `--mcp-bridge` не вызывает `gui()`, не берёт lock и не создаёт окно. В прогоне пользователя bridge не создал сокета и не запустил host (`channelFileCreatedByBridge: false`, `hostStartedByBridge: false`).

## Конфигурация клиентов (MCP-07)

Не проверено на реальном клиенте: ни Claude Code, ни Codex с этими конфигами не запускались. Пути — примеры. В спайке бинарник называется `second-brain-spike`.

Установленная или распакованная сборка (`/opt/second-brain/second-brain`):

Claude Code, `.mcp.json`:

```json
{
  "mcpServers": {
    "second-brain": {
      "command": "/opt/second-brain/second-brain",
      "args": ["--mcp-bridge", "--ozone-platform=headless"]
    }
  }
}
```

Codex, `config.toml`:

```toml
[mcp_servers.second-brain]
command = "/opt/second-brain/second-brain"
args = ["--mcp-bridge", "--ozone-platform=headless"]
```

AppImage: те же ключи, `command` — путь к файлу `.AppImage` (например `/home/<user>/Apps/Second-Brain.AppImage`). Особенности:

- В продуктовой конфигурации нет `APPIMAGE_EXTRACT_AND_RUN`. В extract-режиме stdout ломается (проверено). В FUSE-режиме (проверено на машине пользователя) stdout чист.
- Путь к `.AppImage` для MCP-07 нельзя брать из `process.execPath`: в AppImage он указывает на точку монтирования. Переменная `APPIMAGE` указывает на файл `.AppImage` (проверено в FUSE-режиме).
- `--no-sandbox` добавляется только там, где Chromium sandbox не работает. В конфиге по умолчанию его нет.

Текущая заглушка `mcpClientConfig()` в `packages/core/src/mcp/tools.ts` пишет `command: "second-brain-mcp"`. В пробе такого файла нет. Заглушку нужно заменить на абсолютный путь установленного приложения и `args` с `--mcp-bridge`.

## Рекомендация

Вариант B на AppImage работает только через `-e`-трюк и только там, где AppRun не вставляет `--no-sandbox` (то есть где работает `unshare -Ur true`); в песочнице через AppRun он не работает (код 9), через распакованный бинарник работает (5/5, 148 мс). Поэтому AppImage не даёт B преимущества: для B нужна распакованная или установленная сборка, а AppImage остаётся вне MCP-конфига. Вариант A с собственным временным профилем по PID и `process.exit(0)` на конце stdin — основной кандидат. Причина: он сохраняет `RunAsNode` отключённым (усиленный профиль fuses), по прогону пользователя не трогает профиль приложения, в песочнице чисто запускается, стоит около 318 МБ RSS дерева против 122 МБ у B и не добавляет времени старта. Его цена — SQLite-кэш Chromium в собственном временном профиле и обязательный рабочий Chromium sandbox на целевых ОС. Вариант B не создаёт профиля и не открывает DB вообще, но требует `RunAsNode=Enabled`, то есть отказа от усиленного профиля fuses. Выбор между ними — решение владельца продукта: если строгий критерий «ни одного `.db` у bridge» обязателен, нужен B; если допустима изоляция по профилю (нет файлов профиля приложения, нет core-DB у bridge, файлы только в собственном временном каталоге), берём A. Перед принятием A нужен повтор `run-outside.sh` с исправленной сборкой, где проверка 1 смотрит на core-DB и профиль приложения, а не на любой `.db`, и проверка sandbox на каждой целевой ОС.

## Влияние на SPEC (предложения; SPEC.md не менялся)

- **MCP-05:** заменить «Предлагаемый транспорт…» на: «Bridge — режим `--mcp-bridge` того же бинарника приложения. Клиент запускает `<app> --mcp-bridge --ozone-platform=headless`. Канал — UNIX-сокет в каталоге 0700 (`$XDG_RUNTIME_DIR` или `/run/user/<uid>`), сокет 0600. Bridge не берёт single-instance lock, не создаёт окна и использует собственный временный профиль по PID, никогда профиль приложения.»
- **MCP-06:** добавить: «Без запущенного приложения `initialize` и `tools/list` отвечают, а каждый вызов возвращает ошибку инструмента с текстом «Second Brain не запущен. Откройте приложение и повторите запрос.» Bridge не запускает приложение. Полный выход завершает host и удаляет сокет.»
- **MCP-07:** добавить: «Конфигурация содержит абсолютный путь установленного бинарника и аргументы режима bridge. Для AppImage — путь к файлу `.AppImage`, режим extract-and-run не используется.»
- **§6.2:** строка mcp-bridge: в запрещённых зависимостях добавить «запуск GUI, single-instance lock, любой вывод в stdout кроме JSON-RPC, профиль приложения (userData) и любую общую с приложением БД». Строка core-host: добавить «канал доступен только текущему пользователю (каталог 0700, сокет 0600)».
- **§6.3:** `apps/mcp-bridge` заменить режимом `--mcp-bridge` в `apps/desktop` (вариант A). Отдельный пакет оставить только при варианте B, и тогда в fuses обязан остаться `RunAsNode`.
- **§11 (хранение):** временный профиль bridge не содержит пользовательских данных и очищается при следующем старте bridge (каталоги по мёртвым PID).
- **§16:** добавить риски:
  - «MCP-клиент передаёт процессу минимальное окружение» → каталог сокета выбирается через `/run/user/<uid>`, а не только через `XDG_RUNTIME_DIR`.
  - «Chromium в bridge создаёт SQLite-кэш» → изоляция временным профилем по PID; строгий критерий «ни одного `.db`» не выполним при варианте A.
  - «Два bridge на одном профиле» → профиль по PID, lock не нужен.
  - «AppImage в режиме extract-and-run пишет в stdout» → AppImage не используется как stdio-команда без FUSE.
  - «Chromium sandbox не работает в установленной сборке» → требование к упаковке, проверка на каждой целевой ОС.
  - «Сброс соединения сразу после SIGKILL host» → трактовать как «приложение не запущено».
- **Проверка 1 (тест MCP):** уточнить критерий. Вместо «ни одного `.db`/`.sqlite` у bridge» проверять: «ни один открытый файл дерева bridge не лежит в профиле приложения и не является файлом core-БД». Сейчас критерий строгий; решение за владельцем.
- **§13.1 п. 3:** статус «частично, см. `docs/research/stage2/03-mcp-bridge.md`».

## Прогон вне песочницы

Выполнен пользователем: `bash /tmp/claude-1001/s2-0/mcp/harness/run-outside.sh`, stamp 20261112-153345. Результаты — в разделе «Результаты проверок». Этот прогон шёл на сборке до исправления профиля A, поэтому проверка 1 для A упала по причине, описанной выше.

Повторный прогон с исправленной сборкой (нужен, чтобы закрыть проверку 1 для A по уточнённому критерию) — тот же скрипт: `bash /tmp/claude-1001/s2-0/mcp/harness/run-outside.sh`. Сборка должна быть пересоздана (`npx electron-builder --linux dir --publish never` и `--linux AppImage`). Скрипт пишет `runs/checks-A-outside.json` (или `checks-A-nosandbox-outside.json`), `runs/checks-B-outside.json`, `runs/checks-AppImage-outside.json`, `runs/outside-pids-<время>.txt`, `runs/outside-<время>-*.stderr`, `runs/checks-<вариант>-<время>/` и `runs/outside-{home,cfg,cache,data,state,tmp}/`. Удаляет `$XDG_RUNTIME_DIR/second-brain-spike/` (отказывается стартовать, если он уже есть) и процессы, которые сам запустил (по PID, на EXIT).

## Не проверено

- Исправленный профиль A на настоящем сокете: прогон пользователя шёл на предыдущей сборке. Проверка 1 для A по строгому критерию не выполнена и не может выполниться (Chromium DB в собственном профиле). Уточнённый критерий на сокете не проверен.
- SIGKILL bridge: временный каталог профиля остаётся до следующего старта (логически; на практике не проверено).
- Установленная сборка с рабочим Chromium sandbox (setuid `chrome-sandbox` или user namespaces) на целевых ОС. В песочнице без `--no-sandbox` не работает; на машине пользователя работает.
- B через AppImage через AppRun на машине с user namespaces: не проверено (в песочнице `unshare -Ur` падает). Проверка на машине пользователя: `unshare -Ur true && echo ok` и `ELECTRON_RUN_AS_NODE=1 <AppImage> -e "console.log(process.execPath)"`.
- Реальные клиенты Claude Code и Codex: конфиги, передаваемое окружение, отображение ошибок. Их CLI не запускались.
- AppImage FUSE: измерено на предыдущей сборке. Повторно после исправления профиля A не измерялось.
- Трей и закрытие окна: не тестировались, `window-all-closed` проверен только по коду.
- Windows named pipes: не проверено.
- Клиентское окружение, отличное от SDK по умолчанию (с `XDG_RUNTIME_DIR` или `TMPDIR`) при работающем канале.
- Точная причина `ECONNRESET` сразу после SIGKILL: наблюдалась один раз, обработка принята, причина не выяснена.

## Воспроизведение

Команды из `/tmp/claude-1001/s2-0/mcp/` (сборка и проверки в песочнице):

```bash
export TMPDIR=/tmp/claude-1001 npm_config_cache="$TMPDIR/npm-cache" npm_config_update_notifier=false electron_config_cache="$TMPDIR/electron-cache" ELECTRON_CACHE="$TMPDIR/electron-cache" XDG_CACHE_HOME="$TMPDIR/xdg-cache" ELECTRON_BUILDER_CACHE="$TMPDIR/electron-builder-cache" NODE_USE_ENV_PROXY=1 CSC_IDENTITY_AUTO_DISCOVERY=false
cd "$TMPDIR/s2-0/mcp"
npm install && (cd app && npm install) && node node_modules/electron/install.js
npx electron-builder --linux dir --publish never
npx electron-builder --linux AppImage --publish never
node harness/unit.mjs                              # без сокетов: каталоги, диспетчер, токен
HOME=$PWD/runs/bridge-home RAW_TMPDIR=$PWD/runs/tmp-iso node harness/raw.mjs A-flags --runs 5   # изоляция: fd-проба, старт, RSS
HOME=$PWD/runs/bridge-home RAW_TMPDIR=$PWD/runs/tmp-iso node harness/raw.mjs B-node --runs 5
SB_SPIKE_CHANNEL=tcp TMPDIR=$PWD/runs/tmp-iso node harness/checks.mjs A --no-sandbox --out runs/tcp-A.json   # TEST-ONLY
SB_SPIKE_CHANNEL=tcp TMPDIR=$PWD/runs/tmp-iso node harness/checks.mjs B --no-sandbox --out runs/tcp-B.json   # TEST-ONLY
TMPDIR=$PWD/runs/tmp-bapp node harness/b-appimage.mjs extracted   # B: фиксированный -e через распакованный бинарник
TMPDIR=$PWD/runs/tmp-bapp node harness/b-appimage.mjs appimage    # B: то же через AppImage/AppRun (в песочнице: код 9)
```

Прогон вне песочницы: `bash /tmp/claude-1001/s2-0/mcp/harness/run-outside.sh` (см. раздел «Прогон вне песочницы»).

Код: `app/main.js` (вход, ветка bridge с профилем по PID, GUI и stub-окно), `app/host.js` (host), `app/bridge.js` (bridge), `app/channel.js` (каталог, клиент, диспетчер, TEST-ONLY TCP). Harness: `harness/raw.mjs` (старт, RSS, stdout, fd-проба, профили), `harness/first-json.mjs`, `harness/unit.mjs`, `harness/checks.mjs` (`A|B`, `--no-sandbox`, `--out`), `harness/proc.mjs` (учёт PID), `harness/run-outside.sh`. Переменная `SB_SELF_SWITCHES` в `main.js` существует только для эксперимента с переключателями.
