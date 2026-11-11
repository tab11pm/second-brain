import { useMutation, useQuery } from "@tanstack/react-query";
import type { ProviderSettingsDto, UsageSummary } from "@second-brain/plugin-sdk";
import { SbError } from "@second-brain/plugin-sdk";
import { Badge, Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { formatMoney } from "../../format";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { ProviderForm } from "./ProviderForm";

const USAGE_MS = 5000;

export function Model() {
  const ref = useRouteFocus();
  const core = useCore();
  const settings = useQuery({ queryKey: qk.provider, queryFn: () => core.getProviderSettings() });
  const usage = useQuery({ queryKey: qk.usage, queryFn: () => core.getUsage(), refetchInterval: USAGE_MS });
  return (
    <section className="space-y-8">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.model"]}
      </h1>
      {settings.data && <ProviderStatus settings={settings.data} />}
      <ProviderForm />
      <ConnectionCheck />
      <section aria-labelledby="model-usage" className="space-y-2 rounded-md border bg-card p-4">
        <h2 id="model-usage" className="font-semibold">
          {ru["model.usage.title"]}
        </h2>
        <ScreenState query={usage}>
          {usage.data && <UsageView usage={usage.data} tokenLimit={settings.data?.tokenLimit ?? null} />}
        </ScreenState>
      </section>
    </section>
  );
}

function ProviderStatus({ settings }: { settings: ProviderSettingsDto }) {
  return (
    <div className="space-y-1 rounded-md border bg-card p-4">
      <p>{ru["model.plugin"]!.replace("{value}", settings.pluginId || ru["model.plugin.none"]!)}</p>
      <p>{settings.configured ? ru["model.configured"] : ru["model.unconfigured"]}</p>
    </div>
  );
}

function ConnectionCheck() {
  const core = useCore();
  const check = useMutation({ mutationFn: () => core.testProvider() });
  return (
    <section className="space-y-2 rounded-md border bg-card p-4">
      <div className="flex items-center gap-2">
        <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
          {ru["model.check"]}
        </Button>
        <Badge>{ru["provider.demoBadge"]}</Badge>
      </div>
      {check.isError && <p role="alert">{errorText(check.error)}</p>}
      {check.data &&
        (check.data.ok ? (
          <p role="status">{ru["model.check.ok"]}</p>
        ) : (
          <p role="alert">{errorText(new SbError(check.data.error))}</p>
        ))}
    </section>
  );
}

function UsageView({ usage, tokenLimit }: { usage: UsageSummary; tokenLimit: number | null }) {
  const used = usage.inputTokens + usage.outputTokens;
  return (
    <div className="space-y-1">
      <p>{ru["model.usage.input"]!.replace("{value}", usage.inputTokens.toLocaleString("ru-RU"))}</p>
      <p>{ru["model.usage.output"]!.replace("{value}", usage.outputTokens.toLocaleString("ru-RU"))}</p>
      {/* No tariff means no cost: a zero here would read as a free call. */}
      <p>
        {ru["model.usage.cost"]!.replace("{value}", usage.cost === null ? ru["model.usage.unknown"]! : formatMoney(usage.cost))}
      </p>
      {tokenLimit !== null && (
        <>
          <p>{ru["model.usage.limit"]!.replace("{limit}", String(tokenLimit)).replace("{used}", used.toLocaleString("ru-RU"))}</p>
          {used >= tokenLimit && <p>{ru["model.usage.limitReached"]}</p>}
        </>
      )}
    </div>
  );
}
