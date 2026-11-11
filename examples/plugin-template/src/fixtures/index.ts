// Fictional sessions for the demo disk (ledger R10) and the connector contract test.
// Format (R15): line 1 is the header { id, project }; each next line is one message { id, role, text, timestamp? }.
// That is the line-delimited form of { id, project, messages: [...] }, so the cursor is a line offset.
export const FIXTURE_ROOT = "/home/demo/json-sessions";

function jsonl(...rows: object[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

const PROJECT = "/home/demo/work/json-notes";

export const fixtureFiles: Record<string, string> = {
  [`${FIXTURE_ROOT}/json-1.json`]: jsonl(
    { id: "json-1", project: PROJECT },
    { id: "j1-m1", role: "user", text: "Как сделать экспорт заметок в JSON без потери тегов?", timestamp: "2026-10-20T10:00:00.000Z" },
    { id: "j1-m2", role: "assistant", text: "Сохраняй теги массивом внутри каждой заметки, а не строкой через запятую.", timestamp: "2026-10-20T10:01:00.000Z" },
    { id: "j1-m3", role: "user", text: "Понял. А даты как хранить?" },
    { id: "j1-m4", role: "assistant", text: "Используй ISO 8601 в UTC, тогда файлы читаются в любом часовом поясе.", timestamp: "2026-10-20T10:03:00.000Z" },
  ),
  [`${FIXTURE_ROOT}/json-2.json`]: jsonl(
    { id: "json-2", project: PROJECT },
    { id: "j2-m1", role: "user", text: "Нужна страница статистики для демо-плагина: сколько заметок и заданий в очереди.", timestamp: "2026-11-02T08:00:00.000Z" },
    { id: "j2-m2", role: "assistant", text: "Считай через core.getStatus(): counts и jobCounts. Плагин не должен держать своё состояние.", timestamp: "2026-11-02T08:01:00.000Z" },
    { id: "j2-m3", role: "user", text: "Спасибо, готово." },
  ),
};
