import { useState } from "react";
import { Outlet, useLocation } from "react-router";
import { Button, Toaster, cn } from "@second-brain/ui";
import { ErrorBoundary } from "../state/ErrorBoundary";
import { ru } from "../i18n/ru";
import { DemoPanel } from "./DemoPanel";
import { Nav } from "./Nav";
import { StatusBar } from "./StatusBar";

export function Shell() {
  const [collapsed, setCollapsed] = useState(false);
  const { pathname } = useLocation();
  return (
    <div className="flex h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {ru["shell.skip"]}
      </a>
      <div className="flex min-h-0 flex-1">
        <aside className={cn("flex shrink-0 flex-col gap-3 overflow-y-auto border-r p-3", collapsed ? "w-16" : "w-60")}>
          <header className="flex items-center justify-between gap-2">
            {!collapsed && <p className="font-semibold">{ru["shell.app"]}</p>}
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={!collapsed}
              aria-controls="main-nav"
              onClick={() => setCollapsed((c) => !c)}
            >
              {collapsed ? (
                <>
                  <span aria-hidden="true">›</span>
                  <span className="sr-only">{ru["shell.menu.expand"]}</span>
                </>
              ) : (
                ru["shell.menu.collapse"]
              )}
            </Button>
          </header>
          <Nav collapsed={collapsed} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto p-6">
            {/* Keyed by pathname: a render error on one screen does not stick to the next. */}
            <ErrorBoundary key={pathname}>
              <Outlet />
            </ErrorBoundary>
          </main>
          <DemoPanel />
          <StatusBar />
        </div>
        <Toaster />
      </div>
    </div>
  );
}
