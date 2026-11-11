export const strings = {
  manifestDescription: "Демо-коннектор истории Claude Code в формате проект/сессия.jsonl. Только чтение.",
  notFound: "Каталог проектов Claude Code не найден",
  notDirectory: "Ожидался каталог проектов, а найден файл",
  ok: "Каталог проектов Claude Code доступен для чтения",
  expected: "Каталог ~/.claude/projects с файлами <проект>/<сессия>.jsonl (демо-формат)",
  fileMissing: "Файл сессии не найден",
  truncated: "Файл стал короче сохранённого курсора: чтение начато с начала",
  invalidCursor: "Курсор чтения повреждён",
  badLine: (offset: number) => `строка со смещением ${offset}`,
  incomplete: (offset: number) => `запись без обязательных полей, строка со смещением ${offset}`,
};
