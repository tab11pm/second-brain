import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router";
import { cn } from "@second-brain/ui";
import { useCore, useUiPlugins } from "../core-context";
import { ru } from "../i18n/ru";
import { isOnboarded } from "../onboarding";
import { qk } from "../queries";

const CORE_SCREENS = [
  { to: "/status", label: ru["nav.status"] },
  { to: "/search", label: ru["nav.search"] },
  { to: "/projects", label: ru["nav.projects"] },
  { to: "/plugins", label: ru["nav.plugins"] },
  { to: "/model", label: ru["nav.model"] },
  { to: "/mcp", label: ru["nav.mcp"] },
  { to: "/data", label: ru["nav.data"] },
];

// Collapsed, the label stays in the accessible name and a monogram stands in for it.
export function Nav({ collapsed }: { collapsed: boolean }) {
  const core = useCore();
  const uiPlugins = useUiPlugins();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const enabled = new Set(plugins.data?.filter((p) => p.state === "enabled").map((p) => p.id));
  const pluginPages = uiPlugins.flatMap((m) =>
    m.uiPage && enabled.has(m.manifest.id) ? [{ to: `/p/${m.manifest.id}`, label: m.uiPage.navLabel }] : [],
  );
  const items = [
    ...(isOnboarded() ? [] : [{ to: "/welcome", label: ru["nav.welcome"] }]),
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
              {collapsed && (
                <span aria-hidden="true" className="w-5 text-center font-semibold">
                  {item.label?.charAt(0)}
                </span>
              )}
              <span className={collapsed ? "sr-only" : undefined}>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
