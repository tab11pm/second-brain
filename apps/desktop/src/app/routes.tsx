import { Navigate, Outlet, Route, useLocation } from "react-router";
import { Shell } from "./layout/Shell";
import { isOnboarded } from "./onboarding";
import { PluginPage } from "./PluginPage";
import { Projects } from "./screens/Projects/Projects";
import { Search } from "./screens/Search/Search";
import { Settings } from "./screens/Settings/Settings";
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
      <Route path="settings" element={<Navigate to="/settings/sources" replace />} />
      <Route path="settings/:section" element={<Settings />} />
      {/* Old top-level screens moved into settings; the links and bookmarks still work. */}
      <Route path="plugins" element={<Navigate to="/settings/plugins" replace />} />
      <Route path="model" element={<Navigate to="/settings/model" replace />} />
      <Route path="mcp" element={<Navigate to="/settings/agents" replace />} />
      <Route path="data" element={<Navigate to="/settings/data" replace />} />
      <Route path="p/:pluginId/*" element={<PluginPage />} />
      <Route index element={<Navigate to="/search" replace />} />
      <Route path="*" element={<Navigate to="/search" replace />} />
    </Route>
  </Route>
);
