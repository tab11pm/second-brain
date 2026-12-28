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
import { SettingRow } from "../Settings/SettingRow";
import { ProviderForm } from "./ProviderForm";

const USAGE_MS = 5000;

export function Model() {
  const ref = useRouteFocus();
  const core = useCore();
  const simulator = useSimulator();
  const settings = useQuery({ queryKey: qk.provider, queryFn: () => core.getProviderSettings() });
  const usage = useQuery({ queryKey: qk.usage, queryFn: () => core.getUsage(), refetchInterval: USAGE_MS });
  const check = useMutation({ meta: { sound: 'done' }, mutationFn: () => core.testProvider() });
  const keyRejected = check.data?.ok === false && check.data.error.code === "auth_failed";
  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h1 ref={ref} tabIndex={-1}>
          {ru["nav.model"]}
        </h1>
        <p className="text-[15px] text-muted-foreground">{ru["model.lead"]}</p>
      </div>
      {settings.data && <ProviderStatus settings={settings.data} keyRejected={keyRejected} />}
      <SettingRow label={ru["model.check.label"]}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={check.isPending} loading={check.isPending} onClick={() => check.mutate()}>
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
      </SettingRow>
      <ProviderForm onSaved={() => check.reset()} />
      <ScreenState query={usage}>
        {usage.data && <UsageView usage={usage.data} tokenLimit={settings.data?.tokenLimit ?? null} />}
      </ScreenState>
    </section>
  );
}

// The former provider card as one line: the same plugin and state values, the state in words.
function ProviderStatus({ settings, keyRejected }: { settings: ProviderSettingsDto; keyRejected: boolean }) {
  const state = keyRejected
    ? ru["model.state.keyRejected"]!
    : settings.configured
      ? ru["model.configured"]!
      : ru["model.unconfigured"]!;
  // With one provider the id stays as it always was; with a choice on screen the name tells them apart.
  const plugin =
    settings.providers.length > 1 ? (settings.providers.find((p) => p.id === settings.pluginId)?.name ?? settings.pluginId) : settings.pluginId;
  return (
    <p className="text-sm">
      {ru["model.state"]}: <span className="font-semibold">{state}</span> · {ru["model.plugin"]}:{" "}
      {plugin || ru["model.plugin.none"]}
    </p>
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
