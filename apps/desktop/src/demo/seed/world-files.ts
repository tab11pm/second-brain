// Demo-format seed for the virtual disk (§12.2). Not the real Codex or Claude Code layout (§13.1).
// Every dated value is fixed, so the seed is the same on every load.
import { fixtureFiles } from "@second-brain/example-plugin-template";

export const CODEX_ROOT = "/home/demo/.codex/sessions";
const CLAUDE_ROOT = "/home/demo/.claude/projects";

const ATLAS = "/home/demo/work/atlas-api";
const PIXEL = "/home/demo/work/pixel-notes";
const INFRA = "/home/demo/work/infra-scripts";

export const SEED_SESSION_ID = {
  atlasJwt: "5a1e0c01-7d2b-4c11-9a10-000000000001",
  atlasHttpOnly: "5a1e0c01-7d2b-4c11-9a10-000000000002",
  atlasConnRefused: "5a1e0c01-7d2b-4c11-9a10-000000000003",
  atlasMigration: "5a1e0c01-7d2b-4c11-9a10-000000000004",
  atlasLoadLog: "5a1e0c01-7d2b-4c11-9a10-000000000005",
  pixelCursor: "5a1e0c01-7d2b-4c11-9a10-000000000011",
  pixelExport: "5a1e0c01-7d2b-4c11-9a10-000000000012",
  pixelSync: "5a1e0c01-7d2b-4c11-9a10-000000000013",
  pixelSearch: "5a1e0c01-7d2b-4c11-9a10-000000000014",
  infraDeploy: "5a1e0c01-7d2b-4c11-9a10-000000000021",
  infraKey: "5a1e0c01-7d2b-4c11-9a10-000000000022",
  infraHealth: "5a1e0c01-7d2b-4c11-9a10-000000000023",
} as const;

export interface SeedMessage {
  role: "user" | "assistant";
  text: string;
  // Omits the timestamp field, to model a message whose date is unknown (§8).
  untimed?: boolean;
}

// startedAt is the session's activity time: Codex session_meta.started_at and the first timestamp of a Claude Code file.
export interface SeedSession {
  source: "codex" | "claude";
  id: string;
  cwd: string;
  startedAt: string;
  messages: SeedMessage[];
}

const MINUTE_MS = 60_000;

export function sessionPath(s: SeedSession): string {
  if (s.source === "claude") return `${CLAUDE_ROOT}/${s.cwd.replace(/\//g, "-")}/${s.id}.jsonl`;
  const [yyyy, mm, dd] = s.startedAt.slice(0, 10).split("-");
  return `${CODEX_ROOT}/${yyyy}/${mm}/${dd}/rollout-${s.id}.jsonl`;
}

interface SeedLineMessage {
  id: string;
  role: SeedMessage["role"];
  text: string;
  timestamp?: string;
}

export function messageLine(s: Pick<SeedSession, "source" | "id" | "cwd">, m: SeedLineMessage): string {
  if (s.source === "codex") {
    return JSON.stringify({ type: "message", id: m.id, role: m.role, content: m.text, timestamp: m.timestamp });
  }
  return JSON.stringify({
    type: m.role,
    uuid: m.id,
    sessionId: s.id,
    cwd: s.cwd,
    timestamp: m.timestamp,
    message: { content: m.text },
  });
}

export function sessionText(s: SeedSession): string {
  const lines: string[] = [];
  if (s.source === "codex") {
    lines.push(JSON.stringify({ type: "session_meta", id: s.id, cwd: s.cwd, started_at: s.startedAt }));
  }
  const start = Date.parse(s.startedAt);
  s.messages.forEach((m, k) => {
    lines.push(
      messageLine(s, {
        id: `${s.id}-${k + 1}`,
        role: m.role,
        text: m.text,
        timestamp: m.untimed ? undefined : new Date(start + k * MINUTE_MS).toISOString(),
      }),
    );
  });
  return `${lines.join("\n")}\n`;
}

const LOAD_STEPS = [
  "GET /api/projects: 120 запросов, ошибок нет",
  "SELECT sessions по project_id повторяется для каждого проекта",
  "пул соединений: ожидание до 42 мс при пиках",
  "сборка ответа: JSON 1,2 МБ, сериализация 61 мс",
  "кэш карточек: промахи 37%, TTL 30 с",
  "страница 2 из 9: курсор по updated_at, без OFFSET",
  "middleware auth: проверка подписи 3 мс на запрос",
  "GC pause 14 мс, на p95 почти не влияет",
];

const LOAD_REPORT = [
  "Отчёт прогона, без сокращений:",
  ...Array.from({ length: 100 }, (_, i) => `${i + 1}. ${LOAD_STEPS[i % LOAD_STEPS.length]}, p95 ${150 + ((i * 53) % 120)} мс`),
].join("\n");

const atlasJwt: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.atlasJwt,
  cwd: ATLAS,
  startedAt: "2026-08-18T09:14:00.000Z",
  messages: [
    { role: "user", text: "После перезагрузки вкладки в atlas-api пользователь снова разлогинивается. Посмотри src/auth/session.ts." },
    { role: "assistant", text: "Сессия живёт только в памяти процесса, поэтому после перезагрузки страницы её нет. Предлагаю хранить JWT в localStorage и читать его при старте приложения." },
    { role: "user", text: "А срок жизни? Сейчас выдаётся на 12 часов, для демо этого достаточно?" },
    { role: "assistant", text: "Для текущего этапа достаточно. Вынести сессии в отдельный сервис можно позже, когда появится второй клиент." },
    { role: "user", text: "Записал решение: хранить JWT в localStorage, пока нет отдельного сервиса сессий. На этом всё." },
  ],
};

const atlasHttpOnly: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.atlasHttpOnly,
  cwd: ATLAS,
  startedAt: "2026-10-07T13:40:00.000Z",
  messages: [
    { role: "user", text: "Пересматриваем хранение сессии в atlas-api. JWT в localStorage опасен, если на странице окажется чужой скрипт." },
    { role: "assistant", text: "Предлагаю httpOnly cookie: сервер выставляет её с флагами Secure и SameSite=Lax, а src/auth/session.ts больше не читает токен из браузерного хранилища." },
    { role: "user", text: "А CSRF? Нужна ли отдельная защита для изменяющих запросов?" },
    { role: "assistant", text: "Для GET достаточно SameSite. Для POST, PUT и DELETE добавим проверку заголовка Origin в middleware." },
    { role: "user", text: "Фиксируем: перейти на httpOnly cookie, JWT из localStorage убрать. Проверку Origin делаем сразу, это ещё одна задача." },
  ],
};

const atlasConnRefused: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.atlasConnRefused,
  cwd: ATLAS,
  startedAt: "2026-11-09T16:02:00.000Z",
  messages: [
    { role: "user", text: "На стенде фронт получает ERR_CONNECTION_REFUSED при запросе к /api/session, см. src/auth/session.ts. Порт 8080 вроде поднят, проверь." },
    { role: "assistant", text: "По логам сервер слушает 3000, а клиент ходит на 8080. Это расхождение конфигурации, сеть здесь ни при чём." },
    { role: "user", text: "В src/auth/session.ts тоже читается PORT из окружения, а дефолт 8080. Его и поменять?" },
    { role: "assistant", text: "Да, дефолт должен совпадать с docker-compose. Проверь и прокси в dev-режиме: он должен указывать на тот же адрес." },
    { role: "user", text: "Поправил дефолт, теперь /api/session отвечает 200. Осталось покрыть разбор PORT тестом." },
    { role: "assistant", text: "Тест добавим рядом с конфигурацией: значение из окружения и значение по умолчанию, без сети." },
  ],
};

const atlasMigration: SeedSession = {
  source: "claude",
  id: SEED_SESSION_ID.atlasMigration,
  cwd: ATLAS,
  startedAt: "2026-11-10T08:30:00.000Z",
  messages: [
    { role: "user", text: "Сделай миграцию: в таблице sessions появляется поле revoked_at и индекс по user_id и revoked_at." },
    { role: "assistant", text: "Миграция 0042_sessions_revoked_at готова. Индекс создаётся через CREATE INDEX CONCURRENTLY, чтобы не блокировать запись в таблицу." },
    { role: "user", text: "Ок. А откат? Вдруг после релиза понадобится вернуть как было." },
    { role: "assistant", text: "В down-миграции индекс и колонка удаляются с IF EXISTS, поэтому повторный запуск безопасен." },
    { role: "user", text: "Спасибо. Прогони тесты репозитория и приложи результат, всё ещё нужно проверить на базе с данными." },
  ],
};

// Long session: the 4th message is well over 5000 characters, so it is cut into several chunks.
const atlasLoadLog: SeedSession = {
  source: "claude",
  id: SEED_SESSION_ID.atlasLoadLog,
  cwd: ATLAS,
  startedAt: "2026-11-04T11:05:00.000Z",
  messages: [
    { role: "user", text: "Разбери утренний прогон: /api/projects проседает примерно на 500 одновременных пользователях. Отчёт длинный, но нужен весь." },
    { role: "user", text: LOAD_REPORT },
    { role: "assistant", text: "Главная причина: запрос sessions выполняется отдельно для каждого проекта, то есть N+1. Предлагаю один запрос с группировкой по project_id и пагинацию по курсору." },
    { role: "user", text: "Хорошо, сделай вариант с одним запросом и покажи план. Индекс по project_id нужен, или хватит существующего?" },
  ],
};

const pixelCursor: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.pixelCursor,
  cwd: PIXEL,
  startedAt: "2026-10-03T18:20:00.000Z",
  messages: [
    { role: "user", text: "В pixel-notes на iPad курсор прыгает в конец заметки, когда вставляю картинку из буфера. Где смотреть?" },
    { role: "assistant", text: "Скорее всего, обработчик вставки в src/editor/paste.ts пересчитывает выделение после асинхронной загрузки. Выделение надо восстанавливать по сохранённому смещению, а не по DOM-узлу." },
    { role: "user", text: "Понял. Запоминать смещение до загрузки и возвращать его после вставки?" },
    { role: "assistant", text: "Да. И не пересоздавай весь редактор: достаточно заменить вставленный блок, иначе вебвью теряет фокус." },
    { role: "user", text: "Сделал, курсор остаётся на месте. Проверю на устройстве вечером, всё ещё ищу баг с прокруткой." },
  ],
};

const pixelExport: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.pixelExport,
  cwd: PIXEL,
  startedAt: "2026-10-12T10:45:00.000Z",
  messages: [
    { role: "user", text: "Экспорт в Markdown ломает названия заметок с ё и кавычками, например «Идеи для ёлки» уходит в имя файла с пробелами." },
    { role: "assistant", text: "Нужна нормализация: Unicode NFC, недопустимые символы заменяем дефисом, длина до 80 символов. Это функция safeFileName в src/export/names.ts." },
    { role: "user", text: "А дубликаты? Две заметки с одинаковым заголовком перезапишут друг друга.", untimed: true },
    { role: "assistant", text: "Добавляем короткий идентификатор заметки в конец имени. Тогда имя уникально и не меняется между экспортами." },
    { role: "user", text: "Ок, делаем. Проверим на наборе из 300 заметок, включая заметки с пустым заголовком." },
  ],
};

const pixelSync: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.pixelSync,
  cwd: PIXEL,
  startedAt: "2026-10-19T21:10:00.000Z",
  messages: [
    { role: "user", text: "Sync sometimes drops an edit when two devices were offline. How should we resolve conflicts for note bodies?" },
    { role: "assistant", text: "Keep a parent revision id per note. On conflict keep both bodies as a branch instead of silently picking a winner." },
    { role: "user", text: "Users will hate branches. Could we merge paragraphs automatically when they don't overlap?" },
    { role: "assistant", text: "Yes, for non-overlapping paragraphs. Keep the branch fallback for anything ambiguous and show the conflict with a text status, not only a color." },
  ],
};

const pixelSearch: SeedSession = {
  source: "codex",
  id: SEED_SESSION_ID.pixelSearch,
  cwd: PIXEL,
  startedAt: "2026-10-28T09:00:00.000Z",
  messages: [
    { role: "user", text: "Поиск по заметкам тормозит на 5000 записях: запрос уходит на каждое нажатие клавиши." },
    { role: "assistant", text: "Добавь debounce 300 мс и отмену предыдущего запроса через AbortController. Пересобирать индекс не нужно, для клиента хватит полнотекстового поиска." },
    { role: "user", text: "А если пользователь печатает быстро и ответы приходят не по порядку?" },
    { role: "assistant", text: "Сравнивай номер запроса с последним отправленным и игнорируй устаревший ответ. Тест на это добавь в search.test.ts." },
  ],
};

const infraDeploy: SeedSession = {
  source: "claude",
  id: SEED_SESSION_ID.infraDeploy,
  cwd: INFRA,
  startedAt: "2026-09-02T18:20:00.000Z",
  messages: [
    { role: "user", text: "deploy.sh падает на шаге миграций с таймаутом. Похоже, база ещё не поднялась, а скрипт её не ждёт." },
    { role: "assistant", text: "Добавим ожидание готовности: цикл pg_isready с паузой 2 секунды и лимитом 30 попыток. Без лимита скрипт может висеть бесконечно." },
    { role: "user", text: "Хорошо. А если миграция упала на середине?" },
    { role: "assistant", text: "Миграции идут в транзакциях, частичного состояния не будет. Скрипт должен вернуть ненулевой код и не запускать сервис." },
    { role: "user", text: "Записал. Тогда set -euo pipefail и trap с выводом последних строк лога." },
    { role: "assistant", text: "Да, и очистку временного каталога через trap EXIT, чтобы она срабатывала и при ошибке." },
  ],
};

const infraKey: SeedSession = {
  source: "claude",
  id: SEED_SESSION_ID.infraKey,
  cwd: INFRA,
  startedAt: "2026-09-14T07:55:00.000Z",
  messages: [
    { role: "user", text: "Посмотри .env.example в репозитории инфраструктуры. Там лежит ключ для провайдера, это нормально?" },
    { role: "assistant", text: "Вижу строку LLM_API_KEY=sk-DEMO-not-a-real-key-0000. Это заглушка, но лучше оставить значение пустым и описать в README, откуда брать ключ." },
    { role: "user", text: "Понял. Деплой читает его из окружения, а в CI переменная уже задана через настройки платформы." },
    { role: "assistant", text: "Тогда в скрипте проверяем, что переменная не пустая, и печатаем только её длину, не значение." },
    { role: "user", text: "Сделаю. Проверка должна падать с понятным сообщением, если переменная не задана." },
    { role: "assistant", text: "Да: exit 2 и строка «LLM_API_KEY не задан», без значения в логе." },
  ],
};

const infraHealth: SeedSession = {
  source: "claude",
  id: SEED_SESSION_ID.infraHealth,
  cwd: INFRA,
  startedAt: "2026-09-22T12:30:00.000Z",
  messages: [
    { role: "user", text: "Healthcheck of the reverse proxy marks the service unhealthy after every deploy. Any idea why?" },
    { role: "assistant", text: "The check runs before the upstream is ready. Set a start period of 20 seconds and retry three times before marking it failed." },
    { role: "user", text: "Makes sense. Should the check hit the API or only the proxy?" },
    { role: "assistant", text: "Hit the proxy's own status route. Keep the API check in the smoke test that runs after the deploy." },
    { role: "user", text: "Done. The smoke test now prints response time and fails above 800 ms." },
  ],
};

const SEED_SESSIONS: SeedSession[] = [
  atlasJwt,
  atlasHttpOnly,
  atlasConnRefused,
  atlasMigration,
  atlasLoadLog,
  pixelCursor,
  pixelExport,
  pixelSync,
  pixelSearch,
  infraDeploy,
  infraKey,
  infraHealth,
];

// The pixel-notes file whose line 2 the parserError flag corrupts (line 0 is session_meta).
export const PARSER_ERROR_TARGET = { path: sessionPath(pixelExport), line: 2 };

export function seedWorldFiles(): Record<string, string> {
  return {
    ...Object.fromEntries(SEED_SESSIONS.map((s) => [sessionPath(s), sessionText(s)])),
    ...fixtureFiles,
  };
}
