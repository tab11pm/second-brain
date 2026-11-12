# Этап 2, исследование 1: реальные форматы истории Codex CLI и Claude Code

Статус: исследование завершено 2026-11-12. Скрипты анализа одноразовые и лежат вне репозитория в `/tmp/claude-1001/s2-0/formats/`; `scan.mjs` приведён в приложении. Фикстуры: `plugins/codex/fixtures/` и `plugins/claude-code/fixtures/` (см. их `README.md`).

## Вопрос

Какие реальные форматы имеют история Codex CLI и Claude Code на этой машине (Linux): пути и раскладка файлов, версии клиента, типы записей, сопоставление с контрактом `ConnectorCapability` / `DiscoveredSession` / `SourceMessage` / `SourceIssue` (`packages/plugin-sdk/src/capabilities.ts`), дозапись, ветвление, инструменты, неполные записи, размеры. Что в демо-парсерах и контракте не совпадает с реальностью. Содержимое сессий не выводилось; в отчёте только формы, счётчики и значения-токены.

## Окружение

- Дата снимка: 2026-11-12. Платформа: Linux, Node 26. Чтение только на чтение.
- CLI на PATH: `codex --version` дал `codex-cli 0.162.0`; `claude --version` дал `2.1.310 (Claude Code)`.
- Codex: 661 файл rollout, 193 549 строк, 1 026 639 180 байт (около 981 MiB), 7 значений `cli_version`.
- Claude Code: 80 основных файлов сессий, 87 файлов подзадач (и 87 `meta.json`), 24 каталога проектов, 72 900 строк (основные и подзадачи), версии `2.1.296`, `2.1.310`, `2.1.311`, и один файл без `version`. Каталог `projects/` занимает около 428 МБ.
- Снимок не финальный: текущая сессия Claude Code пишется во время исследования (см. «Дозапись»). Счётчики из разных прогонов могут расходиться на несколько десятков строк по этой причине; эталонный снимок — таблица «Типы записей» в разделе Claude Code.
- Побочное наблюдение: `codex --version` вывел предупреждение, что PATH-алиасы не созданы (файловая система только для чтения). В `~/.codex` за последние 20 минут менялись служебные файлы (`history.jsonl`, `session_index.jsonl`, WAL SQLite, `config.toml`). Причина не установлена (вероятно работающий процесс Codex). Rollout-файлы за последние 10 минут не менялись. Исследование ничего не записывало в `~/.codex` и `~/.claude`; `codex --version` сам пытался создать PATH-алиасы (отказ файловой системы).

## Codex CLI

### Расположение и имена файлов

- Корень: `~/.codex/`. Сессии: `sessions/YYYY/MM/DD/rollout-YYYY-MM-DDTHH-MM-SS-<UUID>.jsonl`. Всего 661 файл, все в `sessions/`. Каталога `archived_sessions/` нет.
- Дата и час в имени файла: локальное время машины. Относительно `timestamp` в записях (UTC) сдвиг +6 или +7 часов для 655 из 661 файлов. Для даты использовать `session_meta.timestamp`, а не имя файла.
- `session_meta.payload.id` совпадает с UUID в имени файла (661 из 661). Значения `id` уникальны по файлам (661 из 661).
- Подзадачи (`parent_thread_id`) тоже хранятся отдельными rollout-файлами в том же дереве (324 файла).
- Рядом с сессиями: `session_index.jsonl` (221 строка с полями `id`, `thread_name`, `updated_at`; все 221 `id` совпадают с потоками, т.е. это заголовки), `history.jsonl`, `config.toml`, `version.json` (ключи `latest_version`, `last_checked_at`, `dismissed_version`), `models_cache.json`, SQLite-базы `state_5`, `logs_2`, `thread_history_1`, `goals_1`, `memories_1`, `queue_1`. Базы и `auth.json` не открывались; `config.toml` и `auth.json` не читались.
- Переопределение корня: `CODEX_HOME` упомянут в выводе `codex --help` (`$CODEX_HOME/<name>.config.toml`). Что именно он переопределяет для истории, не проверено.
- Windows: см. отдельный раздел.

### Версии

Значение `payload.cli_version` в `session_meta` (672 записи, 661 файл; версия берётся из первой записи файла):

| cli_version | файлов | строк |
| --- | --- | --- |
| 0.162.0 | 364 | 67 376 |
| 0.162.1 | 28 | 10 813 |
| 0.163.0 | 76 | 44 117 |
| 0.164.0 | 121 | 47 573 |
| 0.165.0 | 9 | 604 |
| 0.166.0 | 30 | 5 698 |
| 0.167.0 | 33 | 17 368 |

Смена версии внутри одного файла не проверялась. Все семь версий имеют одинаковый набор основных типов (`session_meta`, `turn_context`, `response_item/message`, `response_item/function_call`, `response_item/custom_tool_call` и их `*_output`, `event_msg/*`). Различаются необязательные типы и ключи: `compacted` и `response_item/compaction` есть не во всех версиях (см. матрицу), `response_item/additional_tools` с 0.164.0, `response_item/configuration_update` только в 0.165.0–0.167.0, `world_state` во всех. Прочие источники: `originator` значения `codex-tui` (467 записей `session_meta`) и `ai-coding-companion` (205); `model_provider` значения `openai` (470) и `companion_fixture` (202); `source` значения `vscode` (322) и строка (347); `thread_source` значения `user`, `subagent`, `guardian_review` и отсутствие. Записи с `ai-coding-companion` / `companion_fixture` — отдельный источник, его стоит учитывать при импорте.

### Типы записей

Таблица по всем 193 549 строкам. Тип записи: `type` верхнего уровня; для `response_item`, `event_msg` подтип в `payload.type`.

| Тип | Назначение | Ключевые поля | Записей |
| --- | --- | --- | --- |
| `session_meta` | заголовок потока | `payload.id`, `payload.cwd`, `payload.cli_version`, `payload.timestamp`, `payload.git.{branch,commit_hash,repository_url}` (493 из 672), `payload.forked_from_id` (11), `payload.parent_thread_id` (324), `payload.source` (строка или `{subagent:{thread_spawn:{...}}}`) | 672 (661 файл + 11 копий родителя в форках) |
| `turn_context` | настройки хода | `payload.turn_id`, `payload.root_turn_id`, `payload.cwd`, `payload.model`, `payload.sandbox_policy`, `payload.collaboration_mode` | 3 043 |
| `event_msg/task_started` | начало хода | `payload.turn_id`, `payload.started_at` (мс), `payload.turn_attribution` | 2 983 |
| `event_msg/task_complete` | конец хода | `payload.turn_id`, `payload.last_agent_message`, `payload.duration_ms` | 2 857 |
| `event_msg/turn_aborted` | прерванный ход | `payload.turn_id`, `payload.reason` | 112 |
| `event_msg/item_completed` | дубль элемента UI, `payload.item.type`: CommandExecution 16 045, Reasoning 22 798, AgentMessage 5 505, UserMessage 1 927, FileChange 2 378, SubAgentActivity 2 483, McpToolCall 923, ImageView 716, CollabAgentToolCall 808, Extension 611, ContextCompaction 62, Plan 1 | `payload.item.id`, `payload.item.aggregated_output`, `payload.item.exit_code`, `payload.item.command`, `payload.item.content[]` | 54 257 |
| `event_msg/token_count` | счётчики токенов | `payload.info.total_token_usage`, `payload.info.last_token_usage`, `payload.rate_limits` | 23 242 |
| `event_msg/thread_settings_applied` | настройки потока | `payload.thread_settings` | 2 753 |
| `response_item/message` | текст сообщения; `payload.role`: user 4 171, assistant 5 476, developer 1 776 | `payload.role`, `payload.phase` (`commentary` 2 866, `final_answer` 2 610), `payload.content[].type` (`input_text` 48 683, `output_text` 5 476, `input_image` 56), `payload.content[].text` | 11 423 |
| `response_item/reasoning` | рассуждение | `payload.encrypted_content` (всегда есть, текст недоступен), `payload.summary` (всегда пустой массив) | 23 024 |
| `response_item/function_call` | вызов функции | `payload.name`, `payload.arguments` (JSON-строка), `payload.call_id` | 3 562 |
| `response_item/function_call_output` | результат функции | `payload.call_id`, `payload.output` (строка 3 423; массив 129) | 3 552 |
| `response_item/custom_tool_call` | вызов custom tool | `payload.name` (`exec` 15 929, `apply_patch` 81), `payload.input` (строка), `payload.call_id`, `payload.status` | 16 010 |
| `response_item/custom_tool_call_output` | результат custom tool | `payload.call_id`, `payload.output` (массив `{type,text}` 15 813; строка 196) | 16 009 |
| `response_item/agent_message` | сообщение между агентами | `payload.author`, `payload.recipient`, `payload.content[]` | 3 524 |
| `response_item/additional_tools` | дополнительные инструменты (developer) | — | 191 |
| `response_item/configuration_update` | изменение конфигурации | — | 21 |
| `response_item/compaction` | сжатие (непрозрачно) | `payload.encrypted_content` | 58 |
| `compacted` | сжатие с копией истории | `payload.replacement_history[]`, `payload.replacement_history_metadata[]`, `payload.compaction_response_id` | 66 |
| `token_usage_record` (верхний уровень) | учёт токенов по ответу | `payload.response_id`, `payload.usage` | 22 566 |
| `world_state` (верхний уровень) | снимок окружения и схем инструментов | `payload.state.*` (очень большой) | 1 141 |
| `inter_agent_communication_metadata` (верхний уровень) | служебная метка межагентного обмена | `payload.trigger_turn` | 2 482 |
| `retained_context/verified_answer` | служебный (1 файл, 0.163.0) | — | 1 |

Итого: 193 549 строк. Все записи верхнего уровня имеют `timestamp` (ISO-8601, UTC, миллисекунды, формат `9999-99-99T99:99:99.999Z`) и `ordinal`.

Ключи с неизвестным именем: в `payload` каждого `response_item` есть один динамический ключ длиной 42 символа (строчные буквы и `_`). Его значение: `{turn_id, create_time, content_item_kinds}`, то есть метаданные элемента по его id. Имени в отчёте не приводится; в фикстурах заменён выдуманным ключом той же длины.

Имена инструментов (по вызовам): `exec`, `send_message` (1 678), `wait_agent` (768), `followup_task` (265), `spawn_agent` (212), `sleep` (194), `wait` (152), `list_agents` (111), `request_user_input_async` (104), `apply_patch` (81).

### Сопоставление с контрактом SDK

- `SourceMessage.role`:
  - user: `response_item/message` с `payload.role=user`, текст из `payload.content[].text` (`input_text`).
  - assistant: `response_item/message` с `payload.role=assistant`; `payload.phase` различает промежуточный (`commentary`) и итоговый (`final_answer`) текст.
  - system: `response_item/message` с `payload.role=developer` (инструкции и окружение; их отличие от пользовательского ввода по метаданным не определяется: `metadata.client_authored` всегда `false`, когда присутствует, и отсутствует у 725 user-сообщений).
  - tool: `function_call` и `custom_tool_call` (текст — `arguments` или `input`), результат — `*_output` с тем же `call_id`.
  - reasoning: не читается (`encrypted_content`, `summary` пуст). Пропускать с отдельным видом issue или не выводить.
  - summary: `compacted.payload.replacement_history` — копия истории, при импорте не дублировать; `response_item/compaction` непрозрачен.
- `externalId`: `payload.id` элемента уникален внутри файла, но не между файлами: 1 473 id встречаются в нескольких файлах (форки и подзадачи копируют историю). Нужен ключ `(thread id, payload.id)` или `(файл, ordinal)`.
- `order`: `ordinal` начинается с 0 и идёт подряд в каждом файле (661 из 661). Подходит для порядка и для обнаружения пропусков.
- `eventAt`: `timestamp` (UTC, мс).
- `thread_id` (в `event_msg/item_completed`, `event_msg/thread_settings_applied`, `token_usage_record`) равен `session_meta.payload.id` своего файла во всех случаях: 54 257 + 2 753 + 22 566 записей, включая форки и подзадачи. Родительский id в этих полях не встречается, поэтому по нему ветвление не определяется.
- `DiscoveredSession`:
  - `externalId`: `session_meta.payload.id` (для подзадач `payload.session_id` обычно указывает на родительский поток, и `id` у них другой).
  - `projectPath`: `session_meta.payload.cwd` (есть во всех 672 записях `session_meta`); `turn_context.payload.cwd` может меняться.
  - `title`: `session_index.jsonl` `thread_name` (только для 221 потока из 661); иначе `null`.
  - `lastActivityAt`: `timestamp` последней записи (в `session_meta` это время старта).
  - `locator`: путь к rollout-файлу. Подзадачи (324) и форки (11) — отдельные файлы с `parent_thread_id` / `forked_from_id`.

### Дозапись

- Файл растёт только дописыванием: не наблюдалось. За время проверки ни один rollout не менялся (самый свежий изменён более 10 минут назад), поэтому проверку прошла только Claude Code (см. ниже).
- Возобновление: отдельного маркера возобновления внутри одного файла не найдено. Повторы между файлами есть только у форков (11) и подзадач: форк начинается с собственного `session_meta` (`forked_from_id`), затем копия `session_meta` родителя (`id` родителя), затем `compacted` с копией истории и новые записи. Среди 11 форков в среднем 46% `payload.id` совпадают с родителем. Копии не байт-в-байт (совпадающих строк между файлами 0): порядок и `ordinal` другие.
- Подзадачи: из 324 файлов с `parent_thread_id` 96 содержат `payload.id` родителя.

### Ветвление

- Записей с родительскими ссылками нет. Ветвление = форк: `forked_from_id`, 11 файлов, версии 0.162.0 (2), 0.163.0 (1), 0.164.0 (2), 0.166.0 (6).
- Подзадачи: `source.subagent.thread_spawn` с `parent_thread_id`, `depth`, `agent_path`, `agent_nickname`, `agent_role` (324 файла, версии 0.162.0–0.167.0 без 0.165.0).
- Ходы связаны через `turn_id`, `root_turn_id`, `turn_attribution.parent_turn_id` (в выборке всегда `null`, полностью не разбиралось).

### Неполные записи и ошибки

- Строк, которые не разбираются как JSON: 0 из 193 549.
- Последняя строка без перевода строки: 0 файлов (в реальных данных). Неполная последняя строка не встречалась; логика курсора демо её пропускает (см. матрицу).
- Вызовы без результата: 11 из 19 571 `call_id` (19 560 сопоставлены, 99.9%). Результаты без вызова: 0.
- Неизвестные верхнеуровневые типы: `token_usage_record` (22 566), `world_state` (1 141), `inter_agent_communication_metadata` (2 482), `retained_context/verified_answer` (1). Демо-парсер их пропускает (тип не `message`).
- Прерванные ходы: `event_msg/turn_aborted` (112).

### Размеры (Codex)

- Файлов: 661. Строк на файл: p50 75, p95 1 190, max 12 308. Байт на файл: p50 364 КБ, p95 4.56 МБ, max 169.2 МБ. Максимальная строка: 7.07 МБ.
- Основной объём: `response_item/custom_tool_call_output` 555 МБ (около 54% всех байт), `event_msg/item_completed` 152 МБ, `response_item/reasoning` 98 МБ, `response_item/message` 72 МБ, `world_state` 16 МБ.

## Claude Code

### Расположение и имена файлов

- Корень: `~/.claude/projects/`. Каталоги проектов: 24.
- Имя каталога проекта: каждый символ вне `[A-Za-z0-9]` заменён на `-`. Пример: cwd `/home/demo/projects/atlas` → каталог `-home-demo-projects-atlas`. Правило проверено по `cwd` в строках: для 79 из 79 основных файлов с `cwd` совпадает хотя бы один `cwd` из файла с именем каталога; для первого `cwd` файла совпадает в 77 из 79 (в остальных `cwd` в файле меняется). Длина самого длинного имени каталога 104 символа; признаков хеш-суффикса не найдено.
- Основной файл: `<каталог>/<sessionId>.jsonl`. Имя совпадает с `sessionId` в строках (80 из 80; в каждом файле один `sessionId`).
- Подзадачи: `<каталог>/<sessionId>/subagents/agent-<id>.jsonl` (87) и `agent-<id>.meta.json` (87). В строках подзадачи `sessionId` родительского сеанса (87 из 87), `agentId` равен `<id>` из имени (87 из 87), а в основном файле этот `agentId` встречается на любой глубине вложенности (87 из 87). `meta.json`: `agentType`, `isBuiltIn`, `description`, `toolUseId`, `spawnDepth`, `requestShape`, `requestNonInteractive`, `model` (83 из 87), `finished` (83 из 87), `launchedWithDefaults`, `effort`, `stoppedByUser`.
- Прочие файлы в `projects/`: `<sessionId>/tool-results/*.txt` (19, вынос больших результатов инструментов), `<sessionId>/auto-mode-*` (2), `memory/*.md` (16, это не сессии).
- Рядом: `~/.claude/history.jsonl` (история ввода, не разбиралась), `~/.claude/sessions/<pid>.json` (реестр живых процессов: `sessionId`, `cwd`, `version`, `name`, `status`; не источник сообщений), `stats-cache.json`.
- Переопределение: `CLAUDE_CONFIG_DIR` не проверено (в выводе `claude --help` не найден, бинарник не разбирался).

### Версии

Поле `version` есть в каждой строке `user`, `assistant`, `system`, `attachment` (основные и подзадачи):

| Версия | основных файлов | строк основных | подзадач |
| --- | --- | --- | --- |
| 2.1.296 | 7 | 3 349 | 0 |
| 2.1.310 | 50 | 50 404 | 87 (17 985 строк) |
| 2.1.311 | 22 | 1 160 | 0 |
| (нет поля) | 1 (2 служебные строки) | 2 | 0 |

В 3 файлах значение `version` меняется внутри файла (переход рядом с маркерами `last-prompt`, `cost-state`, `file-history-snapshot`). Признак, что возобновление дописывает в тот же файл.

Отличия по наборам типов (полные данные): ядро (`user`, `assistant`, `attachment`, `queue-operation`, `last-prompt`, `ai-title`, `mode`) есть во всех версиях. `system` и `file-history-snapshot`, `permission-mode` отсутствуют в 2.1.311. `tools-used` только в 2.1.311 (18 файлов). Типы `artifact-*`, `bridge-session`, `frame-link`, `pr-link`, `relocated`, `worktree-state` появляются только в 2.1.310. Опциональные ключи (`serverClassifierContext`, `origin`, `isMeta`, `attributionAgent`, `wireToolInputs` и др.) различаются между версиями.

Установленный `claude` (2.1.310) старше версии в самых новых файлах (2.1.311). Что это значит (другой путь установки или обновление во время сессии), не проверено.

### Типы записей

Все 72 900 строк (основные и подзадачи):

| Тип | Назначение | Ключевые поля | Записей |
| --- | --- | --- | --- |
| `assistant` | ответ модели: одна строка на блок контента (`thinking`, `text`, `tool_use`); строки одного ответа делят `message.id` | `message.id`, `message.model`, `message.content[].type`, `message.stop_reason`, `message.usage`, `requestId`, `uuid`, `parentUuid`, `timestamp` | 18 016 |
| `user` | ввод пользователя (`message.content` строка или массив); результат инструмента (`content[].type=tool_result`, `toolUseResult`); служебные (`isMeta`); сводка сжатия (`isCompactSummary`) | `message.content`, `toolUseResult`, `sourceToolAssistantUUID`, `isMeta` (443), `isCompactSummary` (11), `promptId`, `uuid`, `parentUuid`, `timestamp` | 10 380 |
| `attachment` | вложение или контекст (среда, хуки, навыки); не сообщение | `attachment.type`, `rendered`, `renderedRole`, `uuid`, `parentUuid` | 11 270 |
| `system` | служебные события, подтип в `subtype`: `turn_duration` 564, `stop_hook_summary` 415, `away_summary` 131, `local_command` 55, `informational` 27, `compact_boundary` 11, `model_refusal_fallback` 5, `bridge_status` 1 | `subtype`, `compactMetadata` (у compact_boundary), `logicalParentUuid`, `content`, `level` | 1 209 |
| `ai-title` | заголовок сессии (в 64 файлах несколько записей; брать последнюю) | `aiTitle`, `sessionId` | 2 820 |
| `last-prompt` | последний ввод и указатель листа активной ветки | `lastPrompt`, `leafUuid`, `sessionId` | 3 004 |
| `queue-operation` | очередь ввода: `operation` enqueue 437, dequeue 260, remove 164 (в основных файлах); текст enqueue совпадает с текстом user-строки в 117 из 437 | `operation`, `content`, `sessionId`, `timestamp` | 865 |
| `mode` | режим сессии (первая строка 31 файла) | `mode` | 2 895 |
| `permission-mode` | режим разрешений | `permissionMode` (`auto`) | 1 884 |
| `atis-latch` | служебный флаг | `atis` | 2 944 |
| `file-history-snapshot` / `file-history-delta` | снимки и дельты файлов для отката | `snapshot.trackedFileBackups` (словарь по путям), `backup.*` | 478 / 258 |
| `cost-state` | суммы затрат и времени, записываются при возобновлении | `totalCostUSD`, `modelUsage` (словарь по моделям), `startTime` | 257 |
| `api-request` / `api-request-blob` / `api-request-shape` | телеметрия запросов к API; `api-request-blob` содержит структуры `message` (считалось, что это дубликаты содержимого, не доказано) | `params.*`, `hash`, `message.content[]`, `shape.*` | 8 127 / 7 082 / 211 |
| `bridge-session`, `frame-link`, `worktree-state`, `relocated`, `agent-name`, `tools-used`, `pr-link`, `artifact-autoreact-ledger`, `artifact-comment-monitor`, `continued-in` | служебные маркеры (мост, фреймы, worktree, перенос, имя агента, инструменты, PR, артефакты, продолжение в другом файле) | по типу; `continued-in.continuedInSessionId` | 545, 300, 97, 85, 82, 35, 24, 20, 11, 1 |

Сумма: 72 900. Записей `summary` нет. Сжатие представлено парой: `system/compact_boundary` (с `compactMetadata.trigger=auto` и `logicalParentUuid`) и `user` с `isCompactSummary=true` (по 11 штук).

Имена инструментов (записи `assistant`, `message.content[].name`): Bash 5 079, Read 1 156, Write 565, Edit 427, `mcp__claude-in-chrome__computer` 297, `mcp__claude-in-chrome__javascript_tool` 270, прочие (включая Agent и Skill) около 1 300; всего `tool_use` в `assistant` около 9 100. Записи `api-request-blob` дополнительно содержат `tool_use`, поэтому подсчёты по всем типам завышены.

### Сопоставление с контрактом SDK

- `SourceMessage.role`:
  - user: `user` со строковым `message.content` или с текстовыми частями. Строки с `isMeta` и `isCompactSummary` нужно отмечать отдельно (их сейчас нет в контракте).
  - tool: `user`-строки с `tool_result` (их 9 176 из 10 388 user-строк не содержат текстовой части) и `assistant`-строки с `tool_use`. Связь через `tool_use.id` = `tool_result.tool_use_id` (основные 5 718 из 5 718; подзадачи 3 450 из 3 452).
  - assistant: `assistant`-строки с текстовой частью (2 311 из 18 031 строк; остальные — только `thinking` или только `tool_use`).
  - system: `system` с подтипами; `attachment` — не сообщения.
  - reasoning: `thinking` содержит пустой `thinking` и `signature`, текст не хранится.
- `externalId`: `uuid` строки уникален (40 875 значений, ни одного совпадения между файлами). Но один ответ модели занимает 1–9+ строк: распределение строк на `message.id` (8 009 ответов): 1 строка 2 070, 2 строки 2 902, 3 строки 2 460, 4 строки 382, 5 строк 111, 6 строк 45, 7 строк 19, 8 строк 7, 9+ строк 13. Нужна группировка по `message.id`.
- `order`: порядок строк файла; у `user`, `assistant`, `system`, `attachment` есть `timestamp`, у `mode`, `last-prompt`, `ai-title`, `permission-mode` — нет.
- `DiscoveredSession`:
  - `externalId`: `sessionId` (имя файла).
  - `projectPath`: `cwd` первой строки с `cwd`. В первой строке файла `cwd` нет (80 из 80): первыми стоят `mode`, `last-prompt`, `queue-operation` или `ai-title`.
  - `title`: последняя `ai-title.aiTitle`. Нужно читать хвост файла.
  - `lastActivityAt`: `timestamp` последней строки с меткой времени.
  - `locator`: основной файл. Подзадачи (87) — отдельные файлы того же `sessionId`.

### Дозапись

- Наблюдено. Текущая сессия Claude Code пишется во время исследования. За 60 секунд размер вырос на 94 401 байт (с 1 307 061 до 1 401 462). SHA-256 первых 1 307 061 байта не изменился. Перенос строки в конце файла есть до и после. Файл дописывается, а не переписывается.
- Возобновление: uuid не повторяются между файлами (0 из 40 875). Возобновление дописывает в тот же файл (в 3 файлах видна смена версии внутри файла). Переход в новый файл отмечен маркером `continued-in` (1 запись; целевой файл существует, обратной ссылки нет).

### Ветвление

- `parentUuid` есть у строк `user`, `assistant`, `system`, `attachment`. Точек с 2+ потомками в основных файлах 2 376; их состав:
  - 1 552: `assistant` (tool_use) → {`attachment`, `user` (tool_result)} — параллельные вызовы и вложения, не ветви;
  - 816: `assistant` (tool_use) → {`assistant` того же `message.id`, `user` (tool_result)} — блоки одного ответа, не ветви;
  - 5: настоящие ветви, два пользовательских потомка (2 узла `user` → 2 `user`, 3 узла `system` → 2 `user`);
  - 3: прочие (`attachment` → `assistant`+`system`, `system` → `system`+`user`, `assistant` → `assistant`+`user`).
- Выбор активной ветки: `last-prompt.leafUuid` (3 004 записи).
- Подзадачи (`isSidechain=true`, 13 360 строк всех типов) лежат в отдельных файлах; в основных файлах `isSidechain=true` нет.

### Неполные записи и ошибки

- Строк не JSON: 0 из 72 900. Строк без перевода строки в конце: 0. Неполная последняя строка: 0.
- Вызовы без результата: основные 0 из 5 718; подзадачи 2 из 3 452.
- Первая строка основного файла никогда не содержит `sessionId` и `cwd` (80 из 80): `mode` (31), `last-prompt` (26), `queue-operation` (22), `ai-title` (1).
- Первая строка подзадачи: `type=user`, `parentUuid=null` (87 из 87), с `sessionId` и `cwd`.
- Отсутствуют `timestamp`: у `mode`, `permission-mode`, `last-prompt`, `ai-title`.

### Размеры (Claude Code)

- Основные файлы (80): строк p50 165, p95 4 190, max 6 564; байт p50 830 КБ, p95 27.7 МБ, max 86.2 МБ; максимальная строка 1.37 МБ.
- Подзадачи (87): строк p50 178, p95 476, max 708; байт p50 1.06 МБ, p95 2.36 МБ, max 4.13 МБ; максимальная строка 0.81 МБ.
- Объём: `assistant` 70 МБ, `user` 228 МБ (в основном `tool_result`), `api-request-blob` 66 МБ, `attachment` 51 МБ.

## Матрица поддержки

Значения описывают, насколько целевой коннектор при текущем контракте SDK сможет поддержать возможность формата версии:

- поддерживаем: контракт и предложенный разбор покрывают возможность без потерь;
- частично: нужно расширить контракт или добавить правило (связь вызова с результатом, группировка строк, список файлов сессии);
- нет: контракт не выражает возможность (ветвление, сводка), либо данные можно только пропускать;
- не встречалось: в данных этой версии возможности нет.

| Клиент и версия | Файлов | Сообщения | Инструменты | Ветвление | Сжатие / summary | Subagent | Неполная строка |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Codex 0.162.0 | 364 | поддерживаем | частично | нет | нет | частично | поддерживаем* |
| Codex 0.162.1 | 28 | поддерживаем | частично | не встречалось | нет | частично | поддерживаем* |
| Codex 0.163.0 | 76 | поддерживаем | частично | нет | нет | частично | поддерживаем* |
| Codex 0.164.0 | 121 | поддерживаем | частично | нет | нет | частично | поддерживаем* |
| Codex 0.165.0 | 9 | поддерживаем | частично | не встречалось | не встречалось | не встречалось | поддерживаем* |
| Codex 0.166.0 | 30 | поддерживаем | частично | нет | не встречалось | частично | поддерживаем* |
| Codex 0.167.0 | 33 | поддерживаем | частично | не встречалось | нет | частично | поддерживаем* |
| Claude Code 2.1.296 | 7 | поддерживаем | частично | не встречалось | нет (1 файл) | не встречалось | поддерживаем* |
| Claude Code 2.1.310 | 50 + 87 подзадач | поддерживаем | частично | нет (5 развилок) | нет (7 файлов) | частично | поддерживаем* |
| Claude Code 2.1.311 | 22 | поддерживаем | частично | не встречалось | не встречалось | не встречалось | поддерживаем* |

\* В данных неполная строка не встречалась. Статус относится к логике курсора демо (`parsePage` учитывает только строки с `\n`), который корректен; проверено только логикой, не данными.

Примечания к ячейкам:
- Codex «Сообщения»: `developer` переводится в `system`, `reasoning` не читается; без этого текст есть во всех версиях.
- «Инструменты» везде `частично`: `call_id` (Codex) и `tool_use.id` (Claude) связывают вызов с результатом, но контракт `SourceMessage` не содержит поля связи.
- «Сжатие» у Codex: `compacted` дублирует историю, его нужно пропускать, иначе сообщения задвоятся.
- «Subagent» у Codex (`parent_thread_id`) и Claude (отдельный файл): `частично`, т.к. контракт не связывает подзадачу с родительской сессией.

## Расхождения с демо-парсерами и контрактом SDK

Демо-парсеры описывают выдуманные форматы, поэтому почти весь разбор на реальных данных не работает.

### Демо Claude Code (`plugins/claude-code/src/index.ts`, `parse.ts`)

1. `discover` читает только первую строку (`readFirstLine`) и требует в ней `sessionId` и `cwd`. Реально такой строки нет ни в одном из 80 основных файлов: основные сессии не обнаружатся (0 из 80).
2. `listSessionFiles` рекурсивен. Файлы подзадач (87) подходят под `*.jsonl`; их первая строка содержит `sessionId` родителя и `cwd`, поэтому подзадачи попали бы в список как сессии с чужим `externalId`.
3. `title` всегда `null`; `ai-title` (2 820 записей) не читается.
4. `lastActivityAt` берётся из первой строки, у которой часто нет `timestamp` (`mode`, `last-prompt`).
5. `parseClaudeLine` для строк без текстовой части возвращает пустую строку, а не `null`, поэтому выдаёт пустые сообщения: 9 176 `user`-строк (результаты инструментов, 88% user-строк) и 15 720 `assistant`-строк (87% assistant-строк) дали бы пустой текст. Роль `tool` не используется.
6. `isMeta` (443 user), `isCompactSummary` (11) и `compact_boundary` не различаются: сжатие не моделируется.
7. Ветвление не учитывается: `parentUuid` и `last-prompt.leafUuid` не читаются. Линейное чтение смешало бы 5 реальных развилок.
8. `externalId` = `uuid` строки; группировки по `message.id` (1–9+ строк на ответ) нет.
9. Подзадачи (`isSidechain`, `agentId`) не отличаются от основных сессий.
10. Ошибка контракта курсора: `readText` и `ChangePage.cursor` работают в единицах UTF-16 (`SDK` говорит об этом прямо). Проверка «курсор больше размера файла» сравнивает эти единицы с байтами: для русского текста это занижает порог усечения, ошибкой это не является, но проверка слабее, чем кажется.
11. Положительное: `api-request*`, `file-history-*`, `queue-operation`, `attachment` пропускаются (тип не `user`/`assistant`), что совпадает с тем, что нужно.

### Демо Codex (`plugins/codex/src/parse.ts`, `index.ts`)

1. Формат выдуман: ищется верхнеуровневый `type: "message"` с `id`, `role`, `content` строкой. Реальные сообщения — `response_item` с массивом `payload.content[]`. Из 193 549 строк сообщение распознаётся 0.
2. `parseCodexHead` ждёт верхнеуровневые `id`, `cwd`, `started_at`. В реальном `session_meta` их нет на верхнем уровне (`payload.id`, `payload.cwd`, `payload.timestamp`), поэтому заголовок не находится ни для одного из 661 файла. Сессий 0.
3. Инструменты, `reasoning`, `compacted`, `event_msg/item_completed` (дубли, 54 257 строк) не обрабатываются. Подзадачи и форки не различаются.
4. Версия `cli_version` не записывается, `parserVersion` = `demo-1` не отражает версию формата.
5. Корень по умолчанию `/home/demo/.codex/sessions` и `C:\Users\demo\.codex\sessions` в демо; реальный корень `~/.codex/sessions` и переопределение через `CODEX_HOME` не учтены.

### Контракт SDK (`packages/plugin-sdk/src/capabilities.ts`)

1. `SourceMessage.role`: только `user|assistant|tool|system`. Нет `reasoning` (зашифрованные рассуждения), `summary` (сжатие), `meta` (`isMeta`, служебные записи Codex), поэтому сжатие и служебные записи либо теряются, либо смешиваются с сообщениями.
2. Нет поля связи вызова и результата (`toolCallId`), `toolName?` не связан ни с чем. Вызовы Codex (`call_id`) и Claude (`tool_use.id`) не выражаются.
3. Нет поля ветви или родителя (`parentId`, `branchId`). Ветвление (Claude, 5 развилок; Codex-форки с копиями истории) не выразимо.
4. `externalId` не имеет области: у Codex `payload.id` повторяется в 1 473 случаях между файлами; у Claude одна логическая запись (ответ) — несколько строк с разными `uuid`.
5. `DiscoveredSession.locator` — один путь. Claude-сессия состоит из основного файла и файлов подзадач (87) и `tool-results`; Codex-подзадача — отдельный rollout.
6. `DiscoveredSession.title`, `projectPath`, `lastActivityAt` берутся из одной строки. Реально заголовок — в хвосте файла (`ai-title`) или в другом файле (`session_index.jsonl`), `cwd` нет в первой строке, `timestamp` нет у ряда служебных строк.
7. `SourceIssue.kind`: `unknown_format` (неразбираемая строка) и `incomplete_record` не различают «известный тип, пропущен по намерению», «неполная последняя строка, ждём дозаписи», «вызов без результата». Нужны виды для этих случаев.
8. `ConnectorCapability.formats` и `parserVersion` описывают коннектор целиком. Версия формата у Codex (`cli_version`) и Claude (`version`) меняется внутри одного файла; версию нужно хранить на уровне сессии и файла.
9. `ChangePage.cursor` — строка. Для проверки переписывания файла нужен и байтовый смещение, и отпечаток начала файла (как в проверке дозаписи). Сейчас `cursor` — единицы UTF-16 без отпечатка.
10. `order` в `SourceMessage`: Codex даёт `ordinal` (по файлу), Claude — только порядок строк. Порядок определяется парой (файл, позиция), это не записано в контракте.

## Предложения по SPEC и SDK

1. `SourceMessage`: добавить `kind: "text" | "tool_call" | "tool_result" | "reasoning" | "summary" | "meta"` (роль остаётся). Добавить `toolCallId?`, `sourceLocator` (файл сессии), `phase?` (`commentary` | `final_answer`), `sidechain?` (подзадача).
2. `externalId` — составной: `<sessionId>:<locator-suffix>:<itemId>`. Для Claude группировать строки по `message.id` в одно сообщение (текст склеивать из частей, порядок по первой строке).
3. `DiscoveredSession`: `locators: string[]` (основной файл и подзадачи) или отдельное поле `subagents`; `formatVersion` (`cli_version` или `version`); `title` и `lastActivityAt` читать с хвоста файла (последние 64 КБ) и из `session_index.jsonl` для Codex.
4. `SourceIssue.kind`: добавить `unsupported_record` (известный тип, пропущен), `pending_tail` (неполная последняя строка), `unmatched_tool_call` (вызов без результата). `unknown_format` оставить только для неразбираемого JSON.
5. Ветвление в v1 не моделировать. Claude: импортировать ветку, которой принадлежит `last-prompt.leafUuid`, остальные ветки не импортировать (записать в SPEC как ограничение). Codex: записи, скопированные при форке (совпадающий `payload.id` с родителем), пропускать; импортировать только записи собственного файла.
6. Подзадачи в v1 по умолчанию не импортировать как сессии; учитывать их только как вложения к вызову (`Agent`, `spawn_agent`). Решение зафиксировать в SPEC.
7. Явный список пропускаемых типов коннектора (не ошибки): Claude `api-request`, `api-request-blob`, `api-request-shape`, `file-history-*`, `queue-operation` (кроме отдельного разбора), `attachment`, `atis-latch`, `mode`, `permission-mode`, `frame-link`, `bridge-session`, `worktree-state`, `relocated`, `agent-name`, `tools-used`, `pr-link`, `artifact-*`, `continued-in`, `cost-state`; Codex `event_msg/item_completed` (дубль), `event_msg/token_count`, `event_msg/thread_settings_applied`, `token_usage_record`, `world_state`, `inter_agent_communication_metadata`, `response_item/reasoning`, `response_item/compaction`, `compacted` (копия истории).
8. Приватность: не импортировать и не хранить `encrypted_content` (Codex), `thinking.signature` (Claude), `wireToolInputs`, `serverClassifierContext`. Не читать `~/.codex/auth.json`, `~/.claude/.credentials.json`, `config.toml`, SQLite-базы.
9. `diagnose`: проверять наличие `sessions/` (Codex) или `projects/` (Claude) и хотя бы одного файла, в котором найден заголовок (`session_meta` / строка с `sessionId` и `cwd` в первых N строках). Сообщать найденные версии.
10. Фикстуры из этого исследования (`plugins/*/fixtures/`) подключить к `runConnectorContract` как обязательные кейсы: подзадача, форк, сжатие, обрыв строки, неизвестный тип, каждая версия. Фикстуры содержат только выдуманные данные.
11. Курсор: хранить байтовое смещение и SHA-256 первых K байт; при уменьшении размера или несовпадении отпечатка начинать заново с `truncated`.

## Windows (не проверено)

Пути из документации и из демо, на Windows не проверялись:
- Codex: `%USERPROFILE%\.codex\sessions\…` (по документации; не проверено).
- Claude Code: `%USERPROFILE%\.claude\projects\…` (по документации; не проверено). Правило кодирования каталога для `C:\` не проверялось; предполагается то же, что на Linux.
- Демо использует `C:\Users\demo\.codex\sessions` и `C:\Users\demo\.claude\projects`.

## Самопроверка фикстур

Скрипт `scan.mjs` разобрал фикстуры той же функцией, что и реальные данные (ключи по путям, без значений). Затем `check.mjs` сверил каждый путь ключа фикстуры с реальными путями того же типа записи.

- Claude Code: 12 типов записей, 178 путей ключей. Выдуманных путей 0. Реальных путей 3 958 (26 типов). Покрыто фикстурами 178 (4.5%). Не покрыты 14 типов: `api-request`, `api-request-blob`, `api-request-shape`, `atis-latch`, `queue-operation`, `bridge-session`, `file-history-snapshot`, `file-history-delta`, `frame-link`, `worktree-state`, `relocated`, `artifact-autoreact-ledger`, `artifact-comment-monitor`, `continued-in`. Внутри покрытых типов не покрыто 2 257 необязательных путей.
- Codex: 16 типов, 349 путей. Выдуманных путей 0. Реальных путей 1 143 (23 типа), покрыто 349 (30.5%). Не покрыты 7 типов: `response_item/agent_message`, `event_msg/thread_settings_applied`, `event_msg/turn_aborted`, `response_item/additional_tools`, `response_item/configuration_update`, `world_state`, `retained_context/verified_answer`.
- Проверка значений (`value-check.mjs`): `thread_id` во всех фикстурах Codex совпадает с `session_meta.payload.id` своего файла (16 значений, 0 нарушений). Первая версия генератора писала один и тот же id во все файлы; проверка путей ключей этого не ловит, поэтому добавлена проверка значений. Числа проверки путей после исправления не изменились.
- Отрицательный контроль: в набор фикстур добавлен выдуманный путь `invented.path.zzz`, `check.mjs` пометил его в каждом из 16 типов (ошибка обнаружена).

Фикстуры Claude Code: 9 файлов `.jsonl` (от 4 до 9 строк) и 1 `meta.json`, один обрывается без перевода строки. Фикстуры Codex: 13 файлов `.jsonl` (от 4 до 11 строк), по одному на каждую из 7 версий, плюс подзадача, форк, сжатие, неизвестный тип, обрыв строки и случай с инструментами. Все строки парсятся как JSON, кроме обрывающейся последней строки. `ordinal` в Codex-фикстурах идёт подряд с 0.

## Ограничения и что не проверено

- Снимок от 2026-11-12, текущая сессия Claude Code растёт. Цифры Claude на момент следующего запуска будут больше.
- Дозапись Codex и возобновление Codex в одном файле не наблюдались.
- Не открывались SQLite-базы, `history.jsonl`, `auth.json`, `.credentials.json`, `config.toml`, `tool-results/*.txt`, содержимое `worktrees/` (около 24 тыс. файлов в `~/.codex/worktrees`, не сессии), `memory/*.md`.
- Зашифрованные `encrypted_content` (Codex) и `thinking.signature` (Claude) текста не дают; рассуждения не восстанавливались.
- Для Claude `api-request-blob` не доказано, что его содержимое дублирует сообщения; по структуре похоже.
- Сравнение ключей по путям и по типам записей, значения и типы значений в самопроверке не сверялись.
- Смена версии внутри файла Codex не проверялась.
- `CLAUDE_CONFIG_DIR` и поведение `CODEX_HOME` для истории не проверены.
- Windows не проверялась (см. раздел).
- Таблица «Типы записей» Codex по `event_msg/item_completed` сопоставлена с `response_item` только по id: совпало 28 201 из 54 205 id (остальные — элементы без response_item).

## Приложение: скрипт анализа

Полный текст `scan.mjs` (80 строк, печатает только формы, счётчики и защищённые значения; строка выводится только если она короткая и состоит из `[A-Za-z0-9_.:\-]`, иначе `<str len=N>`; ключи вне этого набора печатаются как `<key>`):

```js
// scan.mjs - shapes and counts of Codex / Claude Code JSONL files (prints no raw strings). usage: find <root> -name "*.jsonl" | node scan.mjs <codex|claude> [keys.json]
import fs from 'node:fs';
import readline from 'node:readline';
import crypto from 'node:crypto';

const client = process.argv[2], keysOut = process.argv[3];
const SAFE = /^[A-Za-z0-9_.:\-]+$/;
const safe = (v) => (typeof v !== 'string' ? String(v) : v.length <= 40 && SAFE.test(v) ? v : `<str len=${v.length}>`);
const keyOut = (k) => (k.length <= 40 && SAFE.test(k) && !(k.length >= 12 && /\d/.test(k)) ? k : '<key>');
const ENUM = new Set(['type', 'payload.type', 'subtype', 'message.role', 'payload.role', 'message.content[].type',
  'message.content[].name', 'payload.name', 'version', 'payload.cli_version', 'payload.originator', 'payload.source', 'payload.model_provider', 'message.model', 'payload.model']);
const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
const q = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
const S = { files: [], types: new Map(), enums: new Map(), ts: new Map(), lineSeen: new Map(), crossDup: 0, uuid: new Map(), kinds: new Map() };

function walk(v, p, d, seen, paths, tk) { // collects key paths (presence per record, value types) and ENUM values
  const tn = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;
  if (p) {
    if (!seen.has(p)) { seen.add(p); const e = paths.get(p) || { n: 0, types: new Set() }; e.n++; paths.set(p, e); }
    paths.get(p).types.add(tn);
    if (ENUM.has(p) && tn === 'string') bump(S.enums, `${tk} | ${p} = ${safe(v)}`);
  }
  if (d > 10 || (tn !== 'object' && tn !== 'array')) return;
  if (tn === 'array') for (const x of v) walk(x, p + '[]', d + 1, seen, paths, tk);
  else for (const k of Object.keys(v)) walk(v[k], p ? `${p}.${keyOut(k)}` : keyOut(k), d + 1, seen, paths, tk);
}

async function scanFile(file) {
  const size = fs.statSync(file).size, fd = fs.openSync(file, 'r'), b = Buffer.alloc(1);
  fs.readSync(fd, b, 0, 1, size - 1); fs.closeSync(fd);
  const kind = /\/subagents\//.test(file) ? 'subagent' : client === 'claude' ? 'main' : 'rollout';
  const f = { kind, bytes: size, endsNl: b[0] === 10, lines: 0, bad: [], maxLen: 0, ver: 'none', calls: new Set(), results: new Set(), kids: new Map(), idx: S.files.length };
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  let i = 0;
  for await (const line of rl) {
    i++;
    if (!line) continue;
    f.lines++; f.maxLen = Math.max(f.maxLen, Buffer.byteLength(line));
    const h = crypto.createHash('sha1').update(line).digest('hex').slice(0, 16), prev = S.lineSeen.get(h);
    if (prev === undefined) S.lineSeen.set(h, f.idx); else if (prev !== f.idx) S.crossDup++;
    let r; try { r = JSON.parse(line); } catch { f.bad.push(i); continue; }
    const tk = client === "codex" && r.payload && typeof r.payload.type === "string" ? `${safe(r.type)}/${safe(r.payload.type)}` : safe(String(r.type));
    const e = S.types.get(tk) || { n: 0, bytes: 0, paths: new Map() }; S.types.set(tk, e); e.n++; e.bytes += Buffer.byteLength(line);
    walk(r, '', 0, new Set(), e.paths, tk);
    if (typeof r.timestamp === 'string') bump(S.ts, r.timestamp.replace(/\d/g, '9'));
    if (f.ver === 'none') { const v = client === 'claude' ? r.version : r.payload?.cli_version; if (v) f.ver = safe(v); }
    if (client === 'claude' && r.uuid) { const s = S.uuid.get(r.uuid) || new Set(); s.add(f.idx); S.uuid.set(r.uuid, s); }
    if (r.parentUuid) { const sig = r.type === 'assistant' ? `A:${r.message?.id}` : `${r.type}:${r.uuid}`; const a = f.kids.get(r.parentUuid) || new Set(); a.add(sig); f.kids.set(r.parentUuid, a); }
    if (r.isSidechain === true) bump(S.kinds, `${kind} sidechain`);
    const parts = client === 'claude' ? (Array.isArray(r.message?.content) ? r.message.content : []) : [r.payload];
    for (const c of parts) {
      if (!c || typeof c !== 'object') continue;
      if (c.type === 'tool_use' || (client === 'codex' && c.call_id && !/output$/.test(c.type))) { f.calls.add(c.call_id ?? c.id); bump(S.enums, `tool name = ${safe(c.name)}`); }
      if (c.type === 'tool_result' || (client === 'codex' && /output$/.test(c.type || ''))) f.results.add(c.tool_use_id ?? c.call_id);
    }
  }
  const tail = f.bad.includes(i) && !f.endsNl, forks = [...f.kids.values()].filter((n) => n.size > 1).length;
  S.files.push({ kind, bytes: f.bytes, lines: f.lines, maxLen: f.maxLen, ver: f.ver, badMid: f.bad.length - (tail ? 1 : 0), truncated: tail, noNl: !f.endsNl,
    calls: f.calls.size, matched: [...f.calls].filter((x) => f.results.has(x)).length, orphanResults: [...f.results].filter((x) => !f.calls.has(x)).length, forks });
}

for await (const file of readline.createInterface({ input: process.stdin })) if (file.trim()) await scanFile(file.trim());
for (const k of [...new Set(S.files.map((f) => f.kind))]) {
  const F = S.files.filter((f) => f.kind === k), L = F.map((f) => f.lines).sort((a, b) => a - b), B = F.map((f) => f.bytes).sort((a, b) => a - b);
  console.log(`== files ${k}: n=${F.length} lines p50=${q(L, .5)} p95=${q(L, .95)} max=${q(L, 1)} bytes p50=${q(B, .5)} p95=${q(B, .95)} max=${q(B, 1)} maxLineB=${Math.max(...F.map((f) => f.maxLen))}`);
  console.log(`   badMid=${F.reduce((a, f) => a + f.badMid, 0)} truncatedLast=${F.filter((f) => f.truncated).length} noTrailingNewline=${F.filter((f) => f.noNl).length} calls=${F.reduce((a, f) => a + f.calls, 0)} matched=${F.reduce((a, f) => a + f.matched, 0)} orphanResults=${F.reduce((a, f) => a + f.orphanResults, 0)} forkNodes=${F.reduce((a, f) => a + f.forks, 0)}`);
  const vers = {}; for (const f of F) { vers[f.ver] ??= { files: 0, lines: 0 }; vers[f.ver].files++; vers[f.ver].lines += f.lines; }
  console.log('   versions:', JSON.stringify(vers));
}
console.log(`== uuids=${S.uuid.size} inMultipleFiles=${[...S.uuid.values()].filter((s) => s.size > 1).length} identicalLinesInOtherFiles=${S.crossDup}`);
console.log('== kinds', JSON.stringify(Object.fromEntries(S.kinds)), '== timestamp patterns', JSON.stringify(Object.fromEntries(S.ts)));
const keys = {};
for (const [tk, e] of [...S.types].sort((a, b) => b[1].n - a[1].n)) {
  console.log(`-- ${tk} n=${e.n} bytes=${e.bytes}`);
  keys[tk] = {};
  for (const [p, pe] of [...e.paths].sort()) { keys[tk][p] = [...pe.types].join('|'); console.log(`   ${p} ${pe.n}/${e.n} ${[...pe.types].join('|')}`); }
}
console.log('== enum values (count)');
for (const [k, n] of [...S.enums].sort((a, b) => b[1] - a[1]).slice(0, 80)) console.log(`   ${n} ${k}`);
if (keysOut) fs.writeFileSync(keysOut, JSON.stringify(keys));
```

Запуск (Node 26, без пакетов; `$TMPDIR` = `/tmp/claude-1001`):

```sh
D=/tmp/claude-1001/s2-0/formats
find ~/.claude/projects -name '*.jsonl' | node $D/scan.mjs claude $D/keys-claude.json > $D/out-claude.txt
find ~/.codex/sessions -name '*.jsonl'  | node $D/scan.mjs codex  $D/keys-codex.json  > $D/out-codex.txt
find plugins/claude-code/fixtures -name '*.jsonl' | node $D/scan.mjs claude $D/keys-fx-claude.json > $D/out-fx-claude.txt
find plugins/codex/fixtures -name '*.jsonl'       | node $D/scan.mjs codex  $D/keys-fx-codex.json  > $D/out-fx-codex.txt
node $D/check.mjs $D/keys-claude.json $D/keys-fx-claude.json
node $D/check.mjs $D/keys-codex.json  $D/keys-fx-codex.json
```

Вспомогательные скрипты в той же папке (тот же принцип печати): `claude-links.mjs`, `claude-links2.mjs` (cwd-правило, связи подзадач), `claude-forks.mjs` (развилки), `claude-facts.mjs` (первые строки, подтипы `system`, содержимое `user`), `codex-items.mjs` (типы `item_completed`, id), `codex-forks.mjs` (форки и подзадачи Codex), `versions-full.mjs` (отличия наборов ключей по версиям), `append-check.mjs <файл> <секунды>` (дозапись, SHA-256 префикса), `demo-empty.mjs` (пустые сообщения демо-парсера), `per-version.mjs`, `gen-claude.mjs` и `gen-codex.mjs` (генерация фикстур из выдуманных значений).
