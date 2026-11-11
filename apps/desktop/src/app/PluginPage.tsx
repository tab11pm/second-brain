import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Navigate, Link, useParams } from "react-router";
import { toast } from "@second-brain/ui";
import { useCore, useUiPlugins } from "./core-context";
import { ru } from "./i18n/ru";
import { qk } from "./queries";
import { ErrorBoundary } from "./state/ErrorBoundary";
import { ScreenState } from "./state/ScreenState";
import { useRouteFocus } from "./use-route-focus";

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
  const ref = useRouteFocus();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const uiPage = uiPlugins.find((m) => m.manifest.id === pluginId)?.uiPage;
  if (uiPage === undefined) return <Unavailable />;
  if (plugins.isSuccess && !plugins.data.some((p) => p.id === pluginId && p.state === "enabled")) {
    return <Unavailable />;
  }
  const { navLabel, Component } = uiPage;
  return (
    <div className="space-y-4">
      <h1 ref={ref} tabIndex={-1}>
        {navLabel}
      </h1>
      <ScreenState query={plugins}>
        <ErrorBoundary
          key={pluginId}
          action={
            <Link to="/plugins" className="mt-2 inline-block text-sm underline">
              {ru["plugin.page.plugins"]}
            </Link>
          }
        >
          <Component core={core} pluginId={pluginId} />
        </ErrorBoundary>
      </ScreenState>
    </div>
  );
}
