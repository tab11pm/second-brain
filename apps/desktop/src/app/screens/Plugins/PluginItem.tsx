import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PluginDto } from "@second-brain/plugin-sdk";
import { Badge, Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { PluginFacts } from "./PluginFacts";
import { refreshPlugins } from "./refresh";
import { RemovePlugin } from "./RemovePlugin";

// The host never starts these, so the UI offers no enable or retry for them (J-05).
const BLOCKED_CODES = new Set(["incompatible_api", "invalid_manifest"]);

// One installed plugin: its manifest facts, state, and only the actions that state allows.
export function PluginItem({ plugin: p }: { plugin: PluginDto }) {
  const core = useCore();
  const qc = useQueryClient();
  const enable = useMutation({ mutationFn: () => core.enablePlugin(p.id), onSettled: () => refreshPlugins(qc) });
  const disable = useMutation({ mutationFn: () => core.disablePlugin(p.id), onSettled: () => refreshPlugins(qc) });
  const busy = enable.isPending || disable.isPending;
  const error = enable.error ?? disable.error;
  const blocked = p.state === "error" && BLOCKED_CODES.has(p.error?.code ?? "");
  const canEnable = !blocked && (p.state === "installed" || p.state === "disabled" || p.state === "error");
  const canDisable = !blocked && (p.state === "enabled" || p.state === "error");
  const enableLabel = p.state === "error" ? ru["plugins.retry"]! : ru["plugins.enable"]!;

  return (
    <li className="space-y-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-semibold">{p.name}</h2>
        {p.builtIn && <Badge variant="secondary">{ru["plugins.builtIn"]}</Badge>}
      </div>
      <p className="text-sm">{p.description}</p>
      <PluginFacts facts={p} />
      <p className="text-sm">
        {ru["plugins.state"]} {ru[`plugins.state.${p.state}`]}
      </p>
      {p.error && <p className="text-sm">{ru[`error.${p.error.code}`] ?? p.error.message}</p>}
      <div className="flex flex-wrap gap-2">
        {canEnable && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`${enableLabel}: ${p.name}`}
            onClick={() => enable.mutate()}
          >
            {enableLabel}
          </Button>
        )}
        {canDisable && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            aria-label={`${ru["plugins.disable"]}: ${p.name}`}
            onClick={() => disable.mutate()}
          >
            {ru["plugins.disable"]}
          </Button>
        )}
        {p.state !== "missing" && <RemovePlugin plugin={p} />}
      </div>
      {error && <p role="alert">{errorText(error)}</p>}
    </li>
  );
}
