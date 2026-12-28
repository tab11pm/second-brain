import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router";
import { Blocks, FolderKanban, LayoutGrid, Search, SlidersHorizontal, type LucideIcon } from "lucide-react";
import { cn } from "@second-brain/ui";
import { useCore, useUiPlugins } from "../core-context";
import { ru } from "../i18n/ru";
import { qk } from "../queries";
import { WorkSummary } from "./WorkSummary";

const DAILY_SCREENS = [
  { to: "/search", label: ru["nav.search"]!, icon: Search },
  { to: "/projects", label: ru["nav.projects"]!, icon: FolderKanban },
];

// The bundled overview plugin gets its grid icon; other plugin pages keep the generic one.
const PLUGIN_ICONS = new Map<string, LucideIcon>([["dashboard", LayoutGrid]]);

// Below 1180px the labels are visually hidden; they stay in the accessible name and in `title`.
export function Nav() {
  const core = useCore();
  const uiPlugins = useUiPlugins();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const enabled = new Set(plugins.data?.filter((p) => p.state === "enabled").map((p) => p.id));
  const pluginPages = uiPlugins.flatMap((m) =>
    m.uiPage && enabled.has(m.manifest.id)
      ? [{ to: `/p/${m.manifest.id}`, label: m.uiPage.navLabel, icon: PLUGIN_ICONS.get(m.manifest.id) ?? Blocks }]
      : [],
  );

  return (
    <nav aria-label={ru["shell.menu.label"]!} className="flex w-[216px] shrink-0 flex-col gap-1 pt-1 pb-2.5 pl-2.5 max-[1179px]:w-14">
      <ul className="space-y-1">
        {[...DAILY_SCREENS, ...pluginPages].map((item) => (
          <li key={item.to}>
            <NavItem to={item.to} label={item.label} icon={item.icon} />
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-col gap-1">
        <WorkSummary />
        <NavItem to="/settings" label={ru["nav.settings"]!} icon={SlidersHorizontal} />
      </div>
    </nav>
  );
}

function NavItem({ to, label, icon: Icon }: { to: string; label: string; icon: LucideIcon }) {
  return (
    <NavLink
      to={to}
      title={label}
      className={({ isActive }) =>
        cn(
          "flex h-9 items-center gap-2.5 rounded-xl px-3 text-sm",
          isActive ? "bg-selected font-semibold text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )
      }
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="max-[1179px]:sr-only">{label}</span>
    </NavLink>
  );
}
