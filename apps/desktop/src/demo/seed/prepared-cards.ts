import type { CardOutput } from "@second-brain/core";
import { SEED_SESSION_ID as S } from "./world-files";

// Key: "<session id>#<chunk index>". Refs are positions inside the chunk ("#n"); the fake LLM turns them into m:<id>.
export type PreparedCards = Record<string, CardOutput>;

const OLD_DECISION = "Хранить JWT в localStorage, пока нет отдельного сервиса сессий";

// First attempt cites a message that does not exist (AI-02 rejection); the retry is correct.
export const BROKEN_FIRST_ATTEMPT_KEY = `${S.infraKey}#0`;

export const PREPARED_CARDS: PreparedCards = {
  [`${S.atlasJwt}#0`]: {
    cards: [
      {
        title: "Хранение сессии: JWT в localStorage",
        summary: "В atlas-api сессия терялась после перезагрузки страницы; до появления сервиса сессий решено хранить JWT в localStorage.",
        keywords: ["JWT", "localStorage", "сессия", "atlas-api"],
        searchQuestions: ["Почему в atlas-api пропадает сессия после перезагрузки?", "Где хранится JWT?"],
        atoms: [
          { type: "problem", text: "Сессия живёт только в памяти процесса и теряется при перезагрузке страницы.", refs: ["#0"] },
          { type: "fact", text: "JWT выдаётся на 12 часов, обновления пока нет.", refs: ["#2"] },
          { type: "decision", text: OLD_DECISION, refs: ["#4"] },
        ],
      },
    ],
  },
  [`${S.atlasHttpOnly}#0`]: {
    cards: [
      {
        title: "Сессия: переход на httpOnly cookie",
        summary: "Сессию решено перенести из localStorage в httpOnly cookie, а изменяющие запросы защитить проверкой Origin.",
        keywords: ["httpOnly", "cookie", "CSRF", "Origin"],
        searchQuestions: ["Как теперь хранится сессия в atlas-api?", "Нужна ли защита от CSRF?"],
        atoms: [
          {
            type: "decision",
            text: "Перейти на httpOnly cookie, JWT из localStorage убрать",
            refs: ["#1", "#4"],
            supersedes: OLD_DECISION,
          },
          {
            type: "constraint",
            text: "Изменяющие запросы (POST, PUT, DELETE) проверяют заголовок Origin в middleware.",
            refs: ["#3"],
          },
        ],
      },
    ],
  },
  [`${S.atlasConnRefused}#0`]: {
    cards: [
      {
        title: "ERR_CONNECTION_REFUSED на стенде: порт 3000 против 8080",
        summary: "Фронт не мог подключиться к /api/session: сервер слушал 3000, клиент ходил на 8080. Причина в конфигурации, не в сети.",
        keywords: ["ERR_CONNECTION_REFUSED", "PORT", "docker-compose", "session"],
        searchQuestions: ["Почему появляется ERR_CONNECTION_REFUSED на стенде?", "Какой порт по умолчанию у session.ts?"],
        atoms: [
          {
            type: "problem",
            text: "Фронт получает ERR_CONNECTION_REFUSED на /api/session: сервер слушает 3000, клиент ходит на 8080.",
            refs: ["#0", "#1"],
          },
          {
            type: "solution",
            text: "Дефолт PORT в src/auth/session.ts совпадает с docker-compose, прокси dev-режима указывает на тот же адрес.",
            refs: ["#2", "#3"],
          },
        ],
      },
    ],
  },
  [`${S.atlasMigration}#0`]: {
    cards: [
      {
        title: "Миграция sessions.revoked_at",
        summary: "Миграция 0042 добавляет колонку revoked_at и индекс, который создаётся без блокировки таблицы.",
        keywords: ["миграция", "revoked_at", "CONCURRENTLY", "sessions"],
        searchQuestions: ["Как добавлен revoked_at в sessions?", "Откатывается ли миграция повторно?"],
        atoms: [
          {
            type: "fact",
            text: "Миграция 0042_sessions_revoked_at добавляет колонку revoked_at и индекс по user_id и revoked_at.",
            refs: ["#0", "#1"],
          },
          {
            type: "solution",
            text: "Индекс создаётся через CREATE INDEX CONCURRENTLY, откат идемпотентен (IF EXISTS).",
            refs: ["#1", "#3"],
          },
        ],
      },
    ],
  },
  [`${S.atlasLoadLog}#0`]: {
    cards: [
      {
        title: "Просадка /api/projects на 500 пользователях",
        summary: "В утреннем прогоне /api/projects проседает на пиковой нагрузке; разбор отчёта вынесен в отдельные карточки.",
        keywords: ["/api/projects", "нагрузка", "прогон", "p95"],
        searchQuestions: ["Почему /api/projects проседает под нагрузкой?"],
        atoms: [{ type: "problem", text: "На 500 одновременных пользователях /api/projects проседает по p95.", refs: ["#0"] }],
      },
    ],
  },
  [`${S.atlasLoadLog}#1`]: {
    cards: [
      {
        title: "Отчёт прогона: повторные запросы sessions",
        summary: "В отчёте видно, что запрос sessions повторяется для каждого проекта, то есть N+1.",
        keywords: ["N+1", "sessions", "project_id", "отчёт"],
        searchQuestions: ["Где N+1 в /api/projects?"],
        atoms: [{ type: "fact", text: "SELECT sessions по project_id повторяется для каждого проекта.", refs: ["#0"] }],
      },
    ],
  },
  [`${S.atlasLoadLog}#2`]: {
    cards: [
      {
        title: "Отчёт прогона: пул соединений и сериализация",
        summary: "Пул соединений ждёт до 42 мс при пиках, сборка ответа занимает 61 мс.",
        keywords: ["пул", "соединения", "сериализация", "JSON"],
        searchQuestions: ["Сколько занимает сериализация ответа /api/projects?"],
        atoms: [{ type: "fact", text: "Пул соединений ждёт до 42 мс при пиках; сборка ответа JSON занимает 61 мс.", refs: ["#0"] }],
      },
    ],
  },
  [`${S.atlasLoadLog}#3`]: {
    cards: [
      {
        title: "Отчёт прогона: кэш карточек",
        summary: "Промахи кэша карточек достигают 37% при TTL 30 с.",
        keywords: ["кэш", "карточки", "TTL", "промахи"],
        searchQuestions: ["Какой TTL у кэша карточек?"],
        atoms: [{ type: "fact", text: "Промахи кэша карточек 37% при TTL 30 с.", refs: ["#0"] }],
      },
    ],
  },
  [`${S.pixelCursor}#0`]: {
    cards: [
      {
        title: "Курсор прыгает при вставке картинки на iPad",
        summary: "После вставки картинки курсор уходит в конец заметки; выделение нужно восстанавливать по смещению.",
        keywords: ["курсор", "iPad", "вставка", "paste"],
        searchQuestions: ["Почему курсор прыгает при вставке картинки?"],
        atoms: [
          { type: "problem", text: "На iPad курсор прыгает в конец заметки после вставки картинки из буфера.", refs: ["#0"] },
          {
            type: "solution",
            text: "Сохранять смещение выделения до загрузки и восстанавливать его после вставки, заменяя только вставленный блок.",
            refs: ["#1", "#3"],
          },
        ],
      },
    ],
  },
  [`${S.pixelExport}#0`]: {
    cards: [
      {
        title: "Имена файлов при экспорте в Markdown",
        summary: "Названия с ё и кавычками ломают имена файлов; дубликаты решаются коротким id заметки.",
        keywords: ["экспорт", "Markdown", "safeFileName", "дубликаты"],
        searchQuestions: ["Как называются файлы при экспорте заметок?"],
        atoms: [
          {
            type: "problem",
            text: "Заголовки с ё и кавычками ломают имя файла; одинаковые заголовки перезаписывают друг друга.",
            refs: ["#0", "#2"],
          },
          {
            type: "solution",
            text: "safeFileName нормализует имя (NFC), заменяет недопустимые символы, обрезает до 80 символов и добавляет короткий id заметки.",
            refs: ["#1", "#3"],
          },
        ],
      },
    ],
  },
  [`${S.pixelSync}#0`]: {
    cards: [
      {
        title: "Sync conflicts: branches and paragraph merge",
        summary: "On conflict both bodies are kept as a branch; non-overlapping paragraphs merge automatically.",
        keywords: ["sync", "conflict", "branch", "paragraphs"],
        searchQuestions: ["How are sync conflicts resolved for note bodies?"],
        atoms: [
          {
            type: "decision",
            text: "On conflict keep both bodies as a branch; merge non-overlapping paragraphs automatically.",
            refs: ["#1", "#3"],
          },
          { type: "constraint", text: "Conflicts are shown with a text status, not only a color.", refs: ["#3"] },
        ],
      },
    ],
  },
  [`${S.pixelSearch}#0`]: {
    cards: [
      {
        title: "Поиск: debounce и устаревшие ответы",
        summary: "Поиск по 5000 заметкам тормозит; решение: debounce 300 мс, отмена запроса и игнорирование устаревшего ответа.",
        keywords: ["поиск", "debounce", "AbortController", "гонка"],
        searchQuestions: ["Как ускорить поиск по заметкам?"],
        atoms: [
          { type: "problem", text: "На 5000 записях поиск тормозит: запрос уходит на каждое нажатие клавиши.", refs: ["#0"] },
          {
            type: "solution",
            text: "Debounce 300 мс, отмена предыдущего запроса через AbortController, устаревший ответ игнорируется по номеру запроса.",
            refs: ["#1", "#3"],
          },
        ],
      },
    ],
  },
  [`${S.infraDeploy}#0`]: {
    cards: [
      {
        title: "deploy.sh: ожидание базы и обработка ошибок",
        summary: "Скрипт деплоя запускал миграции до готовности базы; добавлены ожидание с лимитом и строгий режим bash.",
        keywords: ["deploy.sh", "pg_isready", "миграции", "trap"],
        searchQuestions: ["Почему deploy.sh падает на миграциях?"],
        atoms: [
          { type: "problem", text: "deploy.sh запускает миграции до готовности базы и висит без лимита ожидания.", refs: ["#0"] },
          {
            type: "solution",
            text: "Цикл pg_isready с паузой 2 с и лимитом 30 попыток, set -euo pipefail, очистка временного каталога через trap EXIT.",
            refs: ["#1", "#4", "#5"],
          },
        ],
      },
    ],
  },
  [BROKEN_FIRST_ATTEMPT_KEY]: {
    cards: [
      {
        title: "LLM_API_KEY: не хранить в .env.example",
        summary: "Ключ провайдера не должен лежать в .env.example; скрипт читает его из окружения и не печатает значение.",
        keywords: ["LLM_API_KEY", "окружение", "env", "деплой"],
        searchQuestions: ["Где должен храниться LLM_API_KEY?"],
        atoms: [
          {
            type: "constraint",
            text: "Ключ провайдера не хранится в .env.example; скрипт читает его из окружения и не печатает значение.",
            refs: ["#1", "#3"],
          },
          { type: "solution", text: "Если LLM_API_KEY не задан, скрипт завершается с кодом 2 и понятным сообщением.", refs: ["#5"] },
        ],
      },
    ],
  },
  [`${S.infraHealth}#0`]: {
    cards: [
      {
        title: "Healthcheck прокси: start period и smoke test",
        summary: "Healthcheck срабатывал до готовности upstream; помогают start period 20 с и smoke test после деплоя.",
        keywords: ["healthcheck", "proxy", "start period", "smoke test"],
        searchQuestions: ["Why does the proxy healthcheck fail after deploy?"],
        atoms: [
          {
            type: "fact",
            text: "Healthcheck прокси: start period 20 s, три повтора до статуса failed.",
            refs: ["#1"],
          },
          {
            type: "solution",
            text: "Smoke test after deploy checks response time and fails above 800 ms.",
            refs: ["#3", "#4"],
          },
        ],
      },
    ],
  },
};
