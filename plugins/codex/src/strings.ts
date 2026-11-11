export const strings = {
  manifestDescription: "Демо-коннектор истории Codex в формате rollout-*.jsonl. Только чтение.",
  notFound: "Каталог сессий Codex не найден",
  notDirectory: "Ожидался каталог сессий, а найден файл",
  ok: "Каталог сессий Codex доступен для чтения",
  expected: "Каталог ~/.codex/sessions с файлами rollout-*.jsonl (демо-формат)",
  fileMissing: "Файл сессии не найден",
  truncated: "Файл стал короче сохранённого курсора: чтение начато с начала",
  invalidCursor: "Курсор чтения повреждён",
  badLine: (offset: number) => `строка со смещением ${offset}`,
  incomplete: (offset: number) => `запись без обязательных полей, строка со смещением ${offset}`,
};
