import { Navigate, Outlet, Route, useLocation } from "react-router";
import { Shell } from "./layout/Shell";
import { isOnboarded } from "./onboarding";
import { PluginPage } from "./screens/Plugin/PluginPage";
import { Data } from "./screens/Data/Data";
import { Mcp } from "./screens/Mcp/Mcp";
import { Model } from "./screens/Model/Model";
import { Plugins } from "./screens/Plugins/Plugins";
import { Projects } from "./screens/Projects/Projects";
import { Search } from "./screens/Search/Search";
import { Status } from "./screens/Status/Status";
import { Welcome } from "./screens/Welcome/Welcome";

// Until the first run is done, every route except Welcome goes to Welcome. Once it is done, Welcome
// goes to Status: the wizard resets the unconfirmed selection, which must never run for an onboarded user.
function OnboardingGuard() {
  const { pathname } = useLocation();
  const onboarded = isOnboarded();
  if (pathname === "/welcome") return onboarded ? <Navigate to="/status" replace /> : <Outlet />;
  if (!onboarded) return <Navigate to="/welcome" replace />;
  return <Outlet />;
}

export const appRouteElements = (
  <Route element={<Shell />}>
    <Route element={<OnboardingGuard />}>
      <Route path="welcome" element={<Welcome />} />
      <Route path="status" element={<Status />} />
      <Route path="search" element={<Search />} />
      <Route path="projects" element={<Projects />} />
      <Route path="plugins" element={<Plugins />} />
      <Route path="model" element={<Model />} />
      <Route path="mcp" element={<Mcp />} />
      <Route path="data" element={<Data />} />
      <Route path="p/:pluginId/*" element={<PluginPage />} />
      <Route index element={<Navigate to="/status" replace />} />
      <Route path="*" element={<Navigate to="/status" replace />} />
    </Route>
  </Route>
);
