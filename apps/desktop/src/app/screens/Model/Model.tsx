import { useMutation, useQuery } from "@tanstack/react-query";
import type { ProviderSettingsDto, UsageSummary } from "@second-brain/plugin-sdk";
import { SbError } from "@second-brain/plugin-sdk";
import { Badge, Button, DetailsCard, type DetailsRow } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { detailsText } from "../../details-text";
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
      <ScreenState query={usage}>
        {usage.data && <UsageView usage={usage.data} tokenLimit={settings.data?.tokenLimit ?? null} />}
      </ScreenState>
    </section>
  );
}

function ProviderStatus({ settings }: { settings: ProviderSettingsDto }) {
  return (
    <DetailsCard
      {...detailsText}
      title={ru["model.provider.title"]!}
      rows={[
        { label: ru["model.plugin"]!, value: settings.pluginId || ru["model.plugin.none"]! },
        { label: ru["model.state"]!, value: settings.configured ? ru["model.configured"]! : ru["model.unconfigured"]! },
      ]}
    />
  );
}

function ConnectionCheck() {
  const core = useCore();
  const simulator = useSimulator();
  const check = useMutation({ mutationFn: () => core.testProvider() });
  return (
    <section className="space-y-2 rounded-md border bg-card p-4">
      <div className="flex items-center gap-2">
        <Button variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
          {ru["model.check"]}
        </Button>
        {simulator !== null && <Badge>{ru["provider.demoBadge"]}</Badge>}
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
  const rows: DetailsRow[] = [
    // No tariff means no cost: a zero here would read as a free call.
    { label: ru["model.usage.cost"]!, value: usage.cost === null ? ru["model.usage.unknown"]! : formatMoney(usage.cost) },
    { label: ru["model.usage.used"]!, value: used.toLocaleString("ru-RU") },
  ];
  if (tokenLimit !== null) {
    rows.push({ label: ru["model.usage.limit"]!, value: String(tokenLimit) });
    if (used >= tokenLimit) rows.push({ label: ru["model.usage.limitReached"]!, value: ru["model.usage.paused"]!, pill: true });
  }
  const extraRows: DetailsRow[] = [
    { label: ru["model.usage.input"]!, value: usage.inputTokens.toLocaleString("ru-RU") },
    { label: ru["model.usage.output"]!, value: usage.outputTokens.toLocaleString("ru-RU") },
  ];
  return <DetailsCard {...detailsText} title={ru["model.usage.title"]!} rows={rows} extraRows={extraRows} />;
}
