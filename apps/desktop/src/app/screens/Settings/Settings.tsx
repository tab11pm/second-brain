import type { ComponentType } from "react";
import { NavLink, Navigate, useParams } from "react-router";
import { AppWindow, Bot, Database, Folder, Plug, Puzzle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@second-brain/ui";
import { ru } from "../../i18n/ru";
import { Data } from "../Data/Data";
import { Mcp } from "../Mcp/Mcp";
import { Model } from "../Model/Model";
import { Plugins } from "../Plugins/Plugins";
import { AppSettings } from "./AppSettings";
import { Sources } from "./Sources";

const SECTIONS: { id: string; label: string; icon: LucideIcon; Component: ComponentType }[] = [
  { id: "sources", label: ru["settings.sources"]!, icon: Folder, Component: Sources },
  { id: "model", label: ru["nav.model"]!, icon: Bot, Component: Model },
  { id: "agents", label: ru["nav.mcp"]!, icon: Plug, Component: Mcp },
  { id: "plugins", label: ru["nav.plugins"]!, icon: Puzzle, Component: Plugins },
  { id: "data", label: ru["nav.data"]!, icon: Database, Component: Data },
  { id: "app", label: ru["settings.app"]!, icon: AppWindow, Component: AppSettings },
];

export function Settings() {
  const { section } = useParams();
  const current = SECTIONS.find((s) => s.id === section);
  if (current === undefined) return <Navigate to="/settings/sources" replace />;
  const Current = current.Component;
  return (
    <div className="flex min-h-0 flex-1 gap-2 max-[1179px]:gap-3">
      <div className="panel flex w-[240px] shrink-0 flex-col overflow-auto rounded-[18px] p-2 max-[1179px]:w-[210px]">
        <nav aria-label={ru["settings.menu"]!}>
          <ul className="space-y-1">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <NavLink
                  to={`/settings/${s.id}`}
                  className={({ isActive }) =>
                    cn(
                      "flex min-h-9 items-center gap-2 rounded-xl px-2 py-1.5 text-[13px] whitespace-nowrap",
                      isActive ? "bg-selected font-semibold text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )
                  }
                >
                  <s.icon aria-hidden="true" className="size-4 shrink-0" />
                  {s.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="panel-read @container flex min-w-0 flex-1 flex-col overflow-auto rounded-[18px] px-7 py-6">
        <div className="w-full max-w-[640px] space-y-6">
          <Current />
        </div>
      </div>
    </div>
  );
}
