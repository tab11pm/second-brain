import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router";
import { Activity, Blocks, Bot, Database, FolderKanban, Plug, Puzzle, Search, Sparkles } from "lucide-react";
import { cn } from "@second-brain/ui";
import { useCore, useUiPlugins } from "../core-context";
import { ru } from "../i18n/ru";
import { isOnboarded } from "../onboarding";
import { qk } from "../queries";

const CORE_SCREENS = [
  { to: "/status", label: ru["nav.status"], icon: Activity },
  { to: "/search", label: ru["nav.search"], icon: Search },
  { to: "/projects", label: ru["nav.projects"], icon: FolderKanban },
  { to: "/plugins", label: ru["nav.plugins"], icon: Puzzle },
  { to: "/model", label: ru["nav.model"], icon: Bot },
  { to: "/mcp", label: ru["nav.mcp"], icon: Plug },
  { to: "/data", label: ru["nav.data"], icon: Database },
];

// Collapsed, the label stays in the accessible name and the icon stands in for it.
export function Nav({ collapsed }: { collapsed: boolean }) {
  const core = useCore();
  const uiPlugins = useUiPlugins();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const enabled = new Set(plugins.data?.filter((p) => p.state === "enabled").map((p) => p.id));
  const pluginPages = uiPlugins.flatMap((m) =>
    m.uiPage && enabled.has(m.manifest.id)
      ? [{ to: `/p/${m.manifest.id}`, label: m.uiPage.navLabel, icon: Blocks }]
      : [],
  );
  const items = [
    ...(isOnboarded() ? [] : [{ to: "/welcome", label: ru["nav.welcome"], icon: Sparkles }]),
    ...CORE_SCREENS,
    ...pluginPages,
  ];

  return (
    <nav id="main-nav" aria-label={ru["shell.menu.label"]}>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink
              to={item.to}
              title={collapsed ? item.label : undefined}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2 rounded-md border-l-4 px-2 py-1.5 text-sm hover:bg-accent",
                  isActive ? "border-foreground font-semibold" : "border-transparent",
                )
              }
            >
              <item.icon aria-hidden="true" className="size-4 shrink-0" />
              <span className={collapsed ? "sr-only" : undefined}>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
