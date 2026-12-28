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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-[460px] space-y-2">
          <h1 ref={ref} tabIndex={-1}>
            {ru["nav.plugins"]}
          </h1>
          <p className="text-[15px] text-muted-foreground">{ru["plugins.trust"]}</p>
        </div>
        <InstallFromFolder demo={simulator !== null} />
      </div>
      <ScreenState query={plugins}>
        <ul>{plugins.data?.map((p) => <PluginItem key={p.id} plugin={p} />)}</ul>
      </ScreenState>
    </section>
  );
}
