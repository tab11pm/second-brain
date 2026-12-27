import { createElement, useEffect, useState } from "react";
import { Button } from "@second-brain/ui";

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

function StatisticsPage({ core }) {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const refresh = async () => {
    setError(null);
    try {
      const [sources, projects, jobs] = await Promise.all([core.listSources(), core.listProjects(), core.listJobs()]);
      setStats({ sources: sources.length, projects: projects.length, jobs: jobs.length });
    } catch { setError("Не удалось обновить статистику"); }
  };
  useEffect(() => { void refresh(); }, []);
  return createElement("section", { className: "space-y-4" },
    createElement("h1", null, "Статистика JSON-сессий"),
    createElement("p", { className: "text-muted-foreground" }, "Страница примера использует общий React хоста и CoreClient."),
    stats ? createElement("dl", { className: "grid gap-2 sm:grid-cols-3" },
      createElement("div", null, createElement("dt", null, "Источники"), createElement("dd", null, stats.sources)),
      createElement("div", null, createElement("dt", null, "Проекты"), createElement("dd", null, stats.projects)),
      createElement("div", null, createElement("dt", null, "Задачи"), createElement("dd", null, stats.jobs))) : createElement("p", null, "Загрузка статистики…"),
    error && createElement("p", { role: "alert" }, error),
    createElement(Button, { onClick: () => void refresh() }, "Обновить"));
}

export default { manifest, uiPage: { navLabel: "Статистика JSON", Component: StatisticsPage } };
