# Фикстуры Claude Code (синтетические)

Все значения выдуманы: проекты `atlas` и `borealis`, пути `/home/demo/...`, тексты, идентификаторы, временные метки (`2026-03-14`). Структура ключей, вложенность, типы значений, связывание `tool_use`→`tool_result` и формат времени повторяют реальные записи версий, указанных ниже.

Раскладка как у клиента: `projects/<кодировка cwd>/<sessionId>.jsonl`. Кодировка каталога: каждый символ вне `[A-Za-z0-9]` заменяется на `-` (`/home/demo/projects/atlas` → `-home-demo-projects-atlas`). Подзадачи лежат в `<sessionId>/subagents/agent-<id>.jsonl` и `agent-<id>.meta.json`.

| Файл | Случай | Версия структуры | Опущено или упрощено |
| --- | --- | --- | --- |
| `projects/-home-demo-projects-atlas/…4e01.jsonl` | Обычная сессия: `mode`, `user` (строка), `assistant` (thinking и text с одним `message.id`), `system/turn_duration`, `ai-title`, `last-prompt` | 2.1.310 | `usage` сокращён до токенов ввода/вывода/кэша и `service_tier`; `slug`, `serverClassifierContext`, `permissionDecision` опущены |
| `…4e02.jsonl` | Инструменты: `tool_use` Bash и Agent в одном `message.id` (параллельные вызовы), два `tool_result` с `toolUseResult`, `attachment/environment` | 2.1.310 | `wireToolInputs` и `wireIngestContext` (дубликаты входов инструментов) опущены; `toolUseResult` сокращён до `stdout`, `stderr`, `agentId`, `status` |
| `…4e02/subagents/agent-a0f1e2d3c4b5a6978.jsonl` и `.meta.json` | Сайдчейн-подзадача: `isSidechain: true`, `agentId` в каждой строке, `parentUuid: null` в первой строке | 2.1.310 | `meta.json`: ключи реальные, значения выдуманы; `launchedWithDefaults`, `effort`, `stoppedByUser` опущены |
| `…4e03.jsonl` | Возобновление в том же файле: строки 2.1.296, маркеры `cost-state` и `last-prompt`, затем строки 2.1.311 с другим `cwd` | 2.1.296 + 2.1.311 | `cost-state.modelUsage` пустой (в реальных записях словарь по моделям) |
| `projects/-home-demo-projects-borealis/…4e04.jsonl` | Ветвление: у `user` u1 два пользовательских потомка, `last-prompt.leafUuid` указывает на лист активной ветки | 2.1.310 | — |
| `…4e05.jsonl` | Компакция: `system/compact_boundary` с `compactMetadata` и `logicalParentUuid`, затем `user` с `isCompactSummary: true` | 2.1.310 | `compactMetadata` сокращён (`preCompactArtifactReadVersions`, `preservedSegment`, `preservedMessages` выданы пустыми или выдуманными) |
| `…4e06.jsonl` | Неизвестные типы: `tools-used`, `agent-name`, `pr-link` (парсер демо их не знает) | 2.1.311 | значения выдуманы (`pr-link` ведёт на выдуманный репозиторий) |
| `…4e07.jsonl` | Обрыв: последняя строка без перевода строки и без закрывающих скобок | 2.1.310 | — |
| `…4e08.jsonl` | Только версия 2.1.296: `permission-mode`, `user` с `isMeta: true`, `system/local_command` | 2.1.296 | — |

Не воспроизведено: файл без поля `version`, который в реальных данных содержит только служебные записи (1 файл из 80). Также не воспроизведены `file-history-snapshot`, `api-request*` (телеметрия с дубликатами содержимого) и `queue-operation`: они либо не нужны для разбора сообщений, либо дублируют текст.

Самопроверка структуры описана в отчёте `docs/research/stage2/01-session-formats.md` (раздел «Самопроверка фикстур»): все пути ключей фикстур есть в реальных записях того же типа.
