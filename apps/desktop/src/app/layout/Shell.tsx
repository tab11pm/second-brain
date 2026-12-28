import { Outlet, useLocation } from "react-router";
import { Toaster, cn } from "@second-brain/ui";
import { ErrorBoundary } from "../state/ErrorBoundary";
import { useNotices, useUiPlugins } from "../core-context";
import { ru } from "../i18n/ru";
import { DemoPanel } from "./DemoPanel";
import { HostStopped } from "./HostStopped";
import { Nav } from "./Nav";
import { TitleBar } from "./TitleBar";

export function Shell() {
  const { pathname } = useLocation();
  const notices = useNotices();
  const uiPlugins = useUiPlugins();
  // First run has no menu and no search: the wizard is the whole window.
  const welcome = pathname === "/welcome";
  // Plugin pages are third-party UI, so they sit on one reading surface. Our screens lay out themselves.
  const pluginPage = pathname.startsWith("/p/");
  // layout "panes": the plugin lays out its own panels on the same free canvas as our screens.
  const pluginId = pluginPage ? pathname.slice("/p/".length).split("/")[0] : undefined;
  const panes = uiPlugins.find((m) => m.manifest.id === pluginId)?.uiPage?.layout === "panes";
  const reading = pluginPage && !panes;
  // The document never scrolls: each screen scrolls inside its own panel. clip, not hidden: a hidden root can still be scrolled by focus.
  return (
    <div className="relative flex h-dvh flex-col overflow-clip">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {ru["shell.skip"]!}
      </a>
      <TitleBar search={!welcome} />
      <HostStopped />
      {notices.length > 0 && (
        <div role="alert" className="mx-2.5 mt-1 shrink-0 rounded-xl border border-destructive/40 bg-card px-4 py-2 text-sm">
          {notices.join(" ")}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {!welcome && <Nav />}
        <div className="flex min-w-0 flex-1 flex-col">
          <main id="main" tabIndex={-1} className={cn("relative flex min-h-0 flex-1 flex-col overflow-auto", !welcome && "px-2.5 pt-1 pb-2.5")}>
            {/* Keyed by pathname: a render error on one screen does not stick to the next. */}
            <ErrorBoundary key={pathname} surface={panes}>
              {reading ? (
                <div className="panel-read flex min-h-0 flex-1 flex-col overflow-auto rounded-[18px] p-6">
                  <Outlet />
                </div>
              ) : (
                <Outlet />
              )}
            </ErrorBoundary>
          </main>
          <DemoPanel />
        </div>
      </div>
      <Toaster />
    </div>
  );
}
