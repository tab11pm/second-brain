# Фикстуры Codex CLI (синтетические)

Все значения выдуманы: проект `/home/demo/projects/atlas`, тексты, идентификаторы (`01fa0000-0000-7000-8000-…`), временные метки (`2026-03-14`), ключи `encrypted_content`. Структура ключей, вложенность, типы значений, связывание `call_id`, формат времени и порядок `ordinal` повторяют реальные записи.

Раскладка как у клиента: `sessions/YYYY/MM/DD/rollout-YYYY-MM-DDTHH-MM-SS-<thread-id>.jsonl`. Дата в имени локальная, `timestamp` в записях UTC. `payload.id` совпадает с UUID в имени файла.

Динамический ключ `payload.<itemId>` (в реальных данных 42 символа, строчные буквы и `_`) заменён выдуманным ключом той же длины и того же класса символов. Это ключ метаданных элемента с полями `turn_id`, `create_time`, `content_item_kinds`.

| Файл (суффикс UUID) | Случай | cli_version | Опущено или упрощено |
| --- | --- | --- | --- |
| `…0001` … `…0007` | Обычная сессия, по одному файлу на каждую наблюдаемую версию: 0.162.0, 0.162.1, 0.163.0, 0.164.0, 0.165.0, 0.166.0, 0.167.0. Каждый файл: `session_meta`, `turn_context`, `task_started`, `response_item/message` (user, assistant), `reasoning`, `event_msg/item_completed` (AgentMessage), `token_count`, `task_complete`, `token_usage_record` | соответствующая версия | `base_instructions`, `developer_instructions` сокращены; `rate_limits` в `token_count` опущены; `sandbox`/`permission_profile` сокращены; версионные отличия (например, `response_item/additional_tools` с 0.164.0) не воспроизведены |
| `…0008` | Инструменты: `custom_tool_call` (name `exec`, `input` строка) → `custom_tool_call_output` (массив `input_text`); `function_call` (`wait_agent`, `arguments` JSON-строка) → `function_call_output` (строка); `item_completed/CommandExecution` с `aggregated_output`, `exit_code`, `duration` | 0.167.0 | `namespace`, `status` у `function_call` опущены |
| `…0009` (форк) | Два `session_meta` подряд: первый — свой, с `forked_from_id`; второй — копия родительского `session_meta` (`id` родителя). Затем `compacted` с `replacement_history`, который копирует историю родителя, затем новые элементы | 0.166.0 | В реальном форке скопировано больше элементов (в среднем 46% id совпадают с родителем); здесь один элемент. Родитель — файл `…0006` |
| `…000a` (субагент) | `session_meta` с `source.subagent.thread_spawn`, `parent_thread_id`, `thread_source: "subagent"`; `session_id` указывает на корневой поток `…0007` | 0.167.0 | `agent_nickname` и `agent_path` выдуманы |
| `…000c` | Компакция: `compacted` (`replacement_history`, `compaction_response_id`) и `response_item/compaction` (`encrypted_content`) | 0.163.0 | `retained_context` сокращён; `encrypted_content` выдуман |
| `…000d` | Неизвестный тип верхнего уровня `inter_agent_communication_metadata` (демо-парсер его пропускает) | 0.164.0 | — |
| `…000e` | Обрыв: последняя строка без перевода строки | 0.167.0 | — |

Не воспроизведены: `world_state` (большой блок схем инструментов), `session_index.jsonl` (заголовки потоков), `history.jsonl` и SQLite-базы клиента. Файлы `*.sqlite` не открывались.

Самопроверка структуры описана в отчёте `docs/research/stage2/01-session-formats.md` (раздел «Самопроверка фикстур»): все пути ключей фикстур есть в реальных записях того же типа.
