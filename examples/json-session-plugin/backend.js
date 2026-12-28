const manifest = {
  id: "example.json-sessions",
  name: "Пример: JSON-сессии",
  version: "1.0.0",
  apiVersionRange: "^1.0.0",
  description: "Импортирует вымышленные JSONL-сессии для проверки установки плагинов.",
  author: "Second Brain",
  license: "MIT",
  capabilities: ["connector", "ui-page"],
  entries: { backend: "backend.js", ui: "ui.js" },
  declaredAccess: ["Читает выбранную пользователем папку с JSONL-сессиями", "Сохраняет импортированные записи в базе знаний"],
};

const connector = {
  parserVersion: "1",
  formats: ["fictional-jsonl-sessions"],
  defaultRoots: () => [],
  async diagnose(ctx, root) {
    const entry = await ctx.fs.stat(root);
    return entry?.kind === "dir"
      ? { status: "ok", message: "Папка JSON-сессий доступна", expected: "*.jsonl с session и message объектами" }
      : { status: "not_found", message: "Папка JSON-сессий не найдена", expected: "Выберите папку с JSONL файлами" };
  },
  async discover(ctx, root) {
    const sessions = [];
    const visit = async (dir) => {
      let entries;
      try { entries = await ctx.fs.list(dir); } catch { return; }
      for (const entry of entries) {
        if (entry.kind === "dir") { await visit(entry.path); continue; }
        if (!entry.path.endsWith(".jsonl")) continue;
        try {
          const text = await ctx.fs.readText(entry.path, { start: 0, end: 64 * 1024 });
          const header = JSON.parse(text.slice(0, text.indexOf("\n") < 0 ? text.length : text.indexOf("\n")));
          if (header.type === "session" && typeof header.id === "string" && typeof header.cwd === "string") {
            sessions.push({ externalId: header.id, projectPath: header.cwd, title: header.title ?? null, lastActivityAt: header.startedAt ?? null, sizeBytes: entry.size, locator: entry.path });
          }
        } catch { /* Continue discovery after malformed or inaccessible fixture files. */ }
      }
    };
    await visit(root);
    return sessions;
  },
  async readChanges(ctx, request, signal) {
    if (signal.aborted) throw signal.reason;
    const file = await ctx.fs.stat(request.locator);
    if (!file) throw Object.assign(new Error("Session file missing"), { code: "not_found" });
    const start = request.cursor === null ? 0 : Number(request.cursor);
    const text = await ctx.fs.readText(request.locator, { start, end: start + 512 * 1024 });
    const end = text.lastIndexOf("\n") + 1;
    const messages = [];
    let position = 0;
    while (position < end && messages.length < 50) {
      const newline = text.indexOf("\n", position);
      const order = start + position;
      try {
        const row = JSON.parse(text.slice(position, newline));
        if (row.type === "message" && typeof row.id === "string" && ["user", "assistant", "tool", "system"].includes(row.role) && typeof row.text === "string") {
          messages.push({ externalId: row.id, role: row.role, order, text: row.text, eventAt: row.timestamp ?? null });
        }
      } catch { /* Headers and malformed fixture rows are ignored. */ }
      position = newline + 1;
    }
    const cursor = start + position;
    return { messages, cursor: String(cursor), hasMore: cursor > start && cursor < file.size, issues: [] };
  },
};

export default { manifest, connector };
