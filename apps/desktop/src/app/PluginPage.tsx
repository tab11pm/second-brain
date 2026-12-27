import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate, Link, useNavigate, useParams } from "react-router";
import { toast } from "@second-brain/ui";
import { useCore, useUiPlugins } from "./core-context";
import { ru } from "./i18n/ru";
import { qk } from "./queries";
import { ErrorBoundary } from "./state/ErrorBoundary";
import { ScreenState } from "./state/ScreenState";
import { useRouteFocus } from "./use-route-focus";

// Plugins are untrusted callers of open(): only these targets exist, anything else does nothing.
const SCREEN_PATHS: Record<string, string> = {
  search: "/search",
  projects: "/projects",
  status: "/status",
  model: "/settings/model",
};

export function openTargetPath(target: unknown): string | null {
  if (typeof target !== "object" || target === null) return null;
  const t = target as { record?: unknown; screen?: unknown };
  if (typeof t.record === "string" && t.record !== "") return `/search?${new URLSearchParams({ id: t.record })}`;
  if (typeof t.screen === "string" && Object.hasOwn(SCREEN_PATHS, t.screen)) return SCREEN_PATHS[t.screen]!;
  return null;
}

// A plugin page is reachable only while the plugin is enabled; otherwise the user is sent to the status screen with a notice (UIX-03).
function Unavailable() {
  useEffect(() => {
    toast(ru["plugin.page.unavailable"]);
  }, []);
  return <Navigate to="/status" replace />;
}

export function PluginPage() {
  const { pluginId = "" } = useParams();
  const core = useCore();
  const uiPlugins = useUiPlugins();
  const navigate = useNavigate();
  const ref = useRouteFocus();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const uiPage = uiPlugins.find((m) => m.manifest.id === pluginId)?.uiPage;
  if (uiPage === undefined) return <Unavailable />;
  if (plugins.isSuccess && !plugins.data.some((p) => p.id === pluginId && p.state === "enabled")) {
    return <Unavailable />;
  }
  const { navLabel, Component } = uiPage;
  const panes = uiPage.layout === "panes";
  // The h1 is always passed; a "page" plugin ignores it because the app draws the h1 itself.
  const heading = (
    <h1 ref={ref} tabIndex={-1} className="text-[25px] leading-tight font-bold tracking-[-0.025em]">
      {navLabel}
    </h1>
  );
  const open = (target: unknown) => {
    const path = openTargetPath(target);
    if (path !== null) navigate(path);
  };
  const boundary = (
    <ErrorBoundary
      key={pluginId}
      surface={panes}
      action={
        <Link to="/settings/plugins" className="mt-2 inline-block text-sm underline">
          {ru["plugin.page.plugins"]}
        </Link>
      }
    >
      <Component core={core} pluginId={pluginId} heading={heading} open={open} />
    </ErrorBoundary>
  );
  // "panes": the plugin draws its own h1 and panels on the free canvas. It renders at once, so the h1 is there for route focus.
  if (panes) return <div className="flex min-h-0 flex-1 flex-col gap-2">{boundary}</div>;
  return (
    <div className="space-y-4">
      {heading}
      <ScreenState query={plugins}>{boundary}</ScreenState>
    </div>
  );
}
