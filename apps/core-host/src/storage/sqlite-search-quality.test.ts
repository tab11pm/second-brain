import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test } from "vitest";
import { createSqliteRepository } from "./sqlite-repository";
import { openDatabase } from "./migrations";

const directoryList: string[] = [];
const dbList: DatabaseSync[] = [];
afterEach(async () => {
  dbList.splice(0).forEach((db) => db.close());
  await Promise.all(directoryList.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

const cases: { label: string; query: string; expected: string }[] = [
  { label: "production incident", query: "production release", expected: "prod" },
  { label: "release failure", query: "release failed", expected: "prod" },
  { label: "cache invalidation", query: "cache invalidation", expected: "prod" },
  { label: "invalidation bug", query: "invalidation bug", expected: "prod" },
  { label: "API regression", query: "API bug", expected: "prod" },
  { label: "cache failure", query: "cache failed", expected: "prod" },
  { label: "production cache", query: "production cache", expected: "prod" },
  { label: "release invalidation", query: "release invalidation", expected: "prod" },
  { label: "ошибка импорта", query: "ошибка импорта", expected: "import" },
  { label: "поврежденный файл", query: "поврежденный файл", expected: "import" },
  { label: "ошибка синхронизации", query: "ошибкой синхронизация", expected: "import" },
  { label: "импорт файла", query: "импорта файл", expected: "import" },
  { label: "синхронизация завершилась", query: "синхронизация завершилась", expected: "import" },
  { label: "поврежденная синхронизация", query: "поврежденный синхронизация", expected: "import" },
  { label: "ошибка и файл", query: "ошибка файл", expected: "import" },
  { label: "импорт и ошибка", query: "импорта ошибкой", expected: "import" },
  { label: "SQLite search", query: "SQLite полнотекстового", expected: "search" },
  { label: "FTS5 full text", query: "FTS5 полнотекстового", expected: "search" },
  { label: "backup restore", query: "резервного копирования", expected: "search" },
  { label: "SQLite backup", query: "SQLite резервного", expected: "search" },
  { label: "full text search", query: "полнотекстового поиска", expected: "search" },
  { label: "SQLite FTS5", query: "SQLite FTS5", expected: "search" },
  { label: "search and backup", query: "поиска копирования", expected: "search" },
  { label: "FTS5 search", query: "FTS5 поиска", expected: "search" },
  { label: "session path", query: "src/auth/session.ts", expected: "path" },
  { label: "session extension", query: "session.ts", expected: "path" },
  { label: "JWT cache", query: "JWT кеше", expected: "path" },
  { label: "auth token", query: "auth JWT токен", expected: "path" },
  { label: "path separator", query: "src/auth", expected: "path" },
  { label: "Cyrillic and English", query: "локальном JWT", expected: "path" },
];

test("labeled SQLite search fixture ranks the expected source in top five", async () => {
  const directory = await mkdtemp(join(tmpdir(), "second-brain-search-quality-"));
  directoryList.push(directory);
  const db = openDatabase(join(directory, "quality.db"));
  dbList.push(db);
  const repo = createSqliteRepository(db);
  await repo.write(async (tx) => {
    await tx.put("sessions", { id: "s", sourceId: "src", projectId: "p", externalId: "e", locator: "l", title: null, cursor: null, lastActivityAt: null, missingAt: null, issue: null, processedThroughOrder: 0, sizeBytes: 0 });
    for (const [id, maskedText] of [
      ["prod", "Production release failed after a cache invalidation bug in API."],
      ["import", "Ошибка импорта: поврежденный файл, синхронизация завершилась с ошибкой."],
      ["search", "Переходим на SQLite FTS5 для полнотекстового поиска и резервного копирования."],
      ["path", "Путь src/auth/session.ts сохраняет JWT токен в локальном кеше."],
    ] as const) {
      await tx.put("messages", { id, sessionId: "s", externalMessageId: id, revision: 1, current: true, role: "user", order: 0, maskedText, hash: id, eventAt: null, importedAt: "2026-12-01T00:00:00.000Z" });
    }
    const distractors = [
      "Production API latency increased after a database connection pool change.",
      "Release notes describe a cache hit ratio improvement in the gateway.",
      "The deployment failed because the health check timed out during startup.",
      "A regression in the authorization middleware rejected valid refresh tokens.",
      "Файл конфигурации не найден после обновления рабочего каталога.",
      "Импорт завершился успешно, но новые записи не появились в списке.",
      "Синхронизация источника обнаружила удалённые и переименованные файлы.",
      "Проверка целостности базы данных выполняется перед запуском миграции.",
      "The search endpoint filters results by project and source identifiers.",
      "SQLite transaction rollback preserves the previous repository state.",
      "FTS5 ranks matching documents with BM25 and stable timestamp ordering.",
      "A backup snapshot is copied to a temporary file before atomic rename.",
      "Резервная копия базы хранится отдельно от каталога данных приложения.",
      "Для восстановления требуется повторно выбрать корневую папку источника.",
      "Индекс полнотекстового поиска обновляется триггерами в той же транзакции.",
      "Ошибка SQL запроса не должна менять содержимое исходного файла.",
      "The src/auth middleware validates JWT claims before reading the session.",
      "Path normalization prevents traversal through symbolic links on restore.",
      "The session worker retries transient provider errors after manual approval.",
      "A partial response tail is appended without duplicating earlier messages.",
      "Local HTTP provider returns a 401 response for an expired API key.",
      "MCP tool discovery exposes the configured profile to the desktop host.",
      "The user interface displays a clear diagnostic for an unavailable source.",
      "Database WAL checkpoints are avoided while validating a read-only backup.",
      "Кеширование результатов снижает нагрузку на сетевой API.",
      "Проверка ошибок импорта выводит путь и номер строки без токенов.",
      "Обработчик сообщений удаляет повторяющиеся события провайдера.",
      "Тесты сравнивают английские и русские термины в соседних документах.",
      "The migration runner refuses databases created by a newer application.",
      "A file watcher reports changes only after the stable size interval.",
      "The project picker remembers a selected folder between application restarts.",
      "Сессия источника содержит сообщения и метаданные последней синхронизации.",
      "SQLite stores JSON payloads while the FTS projection contains searchable text.",
      "The backup format marker distinguishes valid snapshots from foreign databases.",
      "An invalid query cannot inject FTS operators or SQL fragments.",
      "The card renderer masks secrets before indexing content for search.",
    ];
    for (const [index, maskedText] of distractors.entries()) {
      const id = `distractor-${index}`;
      await tx.put("messages", { id, sessionId: "s", externalMessageId: id, revision: 1, current: true, role: "assistant", order: index + 10, maskedText, hash: id, eventAt: null, importedAt: "2026-12-01T00:00:00.000Z" });
    }
  });
  let hits = 0;
  let reciprocalRank = 0;
  for (const item of cases) {
    const result = await repo.search!({ text: item.query, limit: 5 }, new Date("2026-12-09T00:00:00.000Z"));
    const rank = result.items.findIndex(({ id }) => id === item.expected);
    if (rank !== -1) {
      hits += 1;
      reciprocalRank += 1 / (rank + 1);
    }
    expect(rank, `${item.label}: ${item.query}`).toBeGreaterThanOrEqual(0);
  }
  console.info(`sqlite labeled search fixture: top5_recall=${hits}/${cases.length}; mrr=${(reciprocalRank / cases.length).toFixed(3)}; fixture=40 synthetic technical docs; not an estimate of real user-history relevance`);
});
