import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { SbBridge } from "@second-brain/core-host/bridge";
import dashboard from "@second-brain/plugin-dashboard";
import type { PluginModule } from "@second-brain/plugin-sdk";
import "@second-brain/ui/styles.css";
import { App } from "./app/App";
import { createChannelCore } from "./app/channel-core";

// Set by the preload; the page has no other route to the core or the shell.
declare global {
  interface Window {
    sb: SbBridge;
  }
}

const basePlugins = [dashboard].filter((module) => module.uiPage !== undefined);

function ElectronApp() {
  const [core] = useState(() => createChannelCore(window.sb.core));
  const [uiPlugins, setUiPlugins] = useState<PluginModule[]>(basePlugins);
  const [pluginErrors, setPluginErrors] = useState<string[]>([]);
  const [registryVersion, setRegistryVersion] = useState(0);
  const [safeMode, setSafeMode] = useState<boolean | null>(null);
  useEffect(() => core.subscribe((event) => {
    if (event.type === "plugin.stateChanged") setRegistryVersion((version) => version + 1);
  }), [core]);
  useEffect(() => window.sb.core.onHostState((state) => {
    setSafeMode(state.state === "running" ? state.safeMode === true : null);
  }), []);
  useEffect(() => {
    if (safeMode !== false) {
      setPluginErrors([]);
      setUiPlugins(basePlugins);
      return;
    }
    let active = true;
    void (async () => {
      const installed = await core.listPlugins();
      const builtInIds = new Set(basePlugins.map((module) => module.manifest.id));
      const failures: string[] = [];
      const external: Array<PluginModule | null> = await Promise.all(installed
        .filter((plugin) => plugin.state === "enabled" && plugin.capabilities.includes("ui-page") && !builtInIds.has(plugin.id))
        .map(async (plugin) => {
          try {
            const entry = await window.sb.shell.getUiPluginEntry?.(plugin.id);
            if (!entry || entry.id !== plugin.id) {
              failures.push(`${plugin.name}: UI-файл плагина недоступен.`);
              return null;
            }
            if (entry.stylesUrl && !document.querySelector(`link[data-sb-plugin-style="${CSS.escape(plugin.id)}"]`)) {
              const style = document.createElement("link");
              style.rel = "stylesheet";
              style.crossOrigin = "anonymous";
              style.href = entry.stylesUrl;
              style.dataset.sbPluginStyle = plugin.id;
              document.head.append(style);
            }
            const loaded = await import(/* @vite-ignore */ entry.url) as { default?: PluginModule };
            const module = loaded.default;
            if (!module || module.manifest.id !== plugin.id || typeof module.uiPage?.Component !== "function") {
              failures.push(`${plugin.name}: UI-модуль не соответствует манифесту.`);
              return null;
            }
            const navLabel = typeof module.uiPage.navLabel === "string" && module.uiPage.navLabel.trim() !== ""
              ? module.uiPage.navLabel
              : entry.navLabel;
            return { ...module, uiPage: { ...module.uiPage, navLabel } };
          } catch {
            failures.push(`${plugin.name}: не удалось загрузить UI. Проверьте файлы плагина и перезапустите приложение.`);
            return null;
          }
        }));
      if (active) {
        const enabledIds = new Set(installed.filter((plugin) => plugin.state === "enabled").map((plugin) => plugin.id));
        document.querySelectorAll<HTMLLinkElement>("link[data-sb-plugin-style]").forEach((style) => {
          if (!enabledIds.has(style.dataset.sbPluginStyle ?? "")) style.remove();
        });
        setPluginErrors(failures);
        setUiPlugins([...basePlugins, ...external.filter((module): module is PluginModule => module !== null)]);
      }
    })().catch(() => undefined);
    return () => { active = false; };
  }, [core, registryVersion, safeMode]);

  // Notices render in the shell, under the title bar, so they never sit under the window buttons.
  return <App boot={{ core, simulator: null, uiPlugins, mcp: null, shell: window.sb, notices: pluginErrors }} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><ElectronApp /></StrictMode>);
