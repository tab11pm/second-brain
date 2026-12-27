import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PluginDto } from "@second-brain/plugin-sdk";
import { Badge, Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { errorText } from "../../state/error-text";
import { SettingRow } from "../Settings/SettingRow";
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
  const kinds = p.capabilities.map((c) => ru[`plugin.capability.${c}`]).join(", ");

  return (
    <li>
      <SettingRow
        label={
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-bold">{p.name}</h2>
            {p.builtIn && <Badge variant="secondary">{ru["plugins.builtIn"]}</Badge>}
          </div>
        }
        hint={
          <>
            {p.description && <p className="text-sm text-foreground">{p.description}</p>}
            <p>
              {kinds} · {ru["plugins.field.version"]} {p.version}
            </p>
            <p className="text-sm text-foreground">
              {ru["plugins.state"]} {ru[`plugins.state.${p.state}`]}
            </p>
            {p.error && <p className="text-sm text-foreground">{ru[`error.${p.error.code}`] ?? p.error.message}</p>}
            <details className="pt-1 text-sm text-foreground">
              <summary className="cursor-pointer">{ru["plugins.facts.title"]}</summary>
              <div className="pt-2">
                <PluginFacts facts={p} />
              </div>
            </details>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          {canEnable && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              loading={enable.isPending}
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
              loading={disable.isPending}
              aria-label={`${ru["plugins.disable"]}: ${p.name}`}
              onClick={() => disable.mutate()}
            >
              {ru["plugins.disable"]}
            </Button>
          )}
          <RemovePlugin plugin={p} />
        </div>
        {error && <p role="alert" className="text-sm">{errorText(error)}</p>}
      </SettingRow>
    </li>
  );
}
