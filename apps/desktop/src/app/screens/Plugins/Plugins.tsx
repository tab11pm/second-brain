import { useQuery } from "@tanstack/react-query";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { InstallFromFolder } from "./InstallFromFolder";
import { PluginItem } from "./PluginItem";

export function Plugins() {
  const ref = useRouteFocus();
  const core = useCore();
  const simulator = useSimulator();
  const plugins = useQuery({ queryKey: qk.plugins, queryFn: () => core.listPlugins() });
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={ref} tabIndex={-1}>
          {ru["nav.plugins"]}
        </h1>
        {/* Demo-only until real plugin installation (S2-6). */}
        {simulator !== null && <InstallFromFolder />}
      </div>
      <ScreenState query={plugins}>
        <ul className="space-y-3">{plugins.data?.map((p) => <PluginItem key={p.id} plugin={p} />)}</ul>
      </ScreenState>
    </section>
  );
}
