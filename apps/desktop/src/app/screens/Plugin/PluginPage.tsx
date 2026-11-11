import { useQuery } from "@tanstack/react-query";
import { Navigate, useParams } from "react-router";
import { useCore, useUiPlugins } from "../../core-context";
import { useRouteFocus } from "../../use-route-focus";
import { ScreenState } from "../../state/ScreenState";
import { qk } from "../../queries";

// Stub: renders the plugin's own page once it is enabled. Task 21 replaces it with the real PluginPage.
export function PluginPage() {
  const { pluginId = "" } = useParams();
  const core = useCore();
  const uiPlugins = useUiPlugins();
  const ref = useRouteFocus();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  const mod = uiPlugins.find((m) => m.manifest.id === pluginId);
  if (mod?.uiPage === undefined) return <Navigate to="/status" replace />;
  if (plugins.isSuccess && !plugins.data.some((p) => p.id === pluginId && p.state === "enabled")) {
    // A disabled plugin's open page falls back to the status screen (UIX-03).
    return <Navigate to="/status" replace />;
  }
  const { navLabel, Component } = mod.uiPage;
  return (
    <div>
      <h1 ref={ref} tabIndex={-1}>
        {navLabel}
      </h1>
      <ScreenState query={plugins}>
        <Component core={core} pluginId={pluginId} />
      </ScreenState>
    </div>
  );
}
