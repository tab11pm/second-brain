import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ProviderSettingsDto, ProviderSettingsInput } from "@second-brain/plugin-sdk";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Input,
} from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { SettingRow } from "../Settings/SettingRow";

const WARNING_KEY = "sb-cloud-warning-accepted";
const DEMO_BASE_URL = "https://demo.invalid/v1";
// The demo provider serves this one model (fake-llm /models); the form cannot be saved with an empty model.
const DEMO_MODEL = "demo-model";

// Blocked storage means the warning is asked again next time, which is the safe side.
function warningAccepted(): boolean {
  try {
    return localStorage.getItem(WARNING_KEY) === "1";
  } catch {
    return false;
  }
}

function acceptWarning(): void {
  try {
    localStorage.setItem(WARNING_KEY, "1");
  } catch {
    // Not stored: the warning is shown again.
  }
}

interface FormState {
  baseUrl: string;
  model: string;
  timeoutMs: string;
  maxInputChars: string;
  tokenLimit: string;
  inputPrice: string;
  outputPrice: string;
  currency: string;
}

function formFrom(s: ProviderSettingsDto, demo: boolean): FormState {
  return {
    baseUrl: s.baseUrl === "" && demo ? DEMO_BASE_URL : s.baseUrl,
    model: s.model === "" && demo ? DEMO_MODEL : s.model,
    timeoutMs: String(s.timeoutMs),
    maxInputChars: String(s.maxInputChars),
    tokenLimit: s.tokenLimit === null ? "" : String(s.tokenLimit),
    inputPrice: s.tariff ? String(s.tariff.inputPer1M) : "",
    outputPrice: s.tariff ? String(s.tariff.outputPer1M) : "",
    currency: s.tariff?.currency ?? "USD",
  };
}

// The key is sent only when typed: an omitted key keeps the one already in memory.
function toInput(f: FormState, apiKey: string): ProviderSettingsInput {
  const priced = f.inputPrice !== "" || f.outputPrice !== "";
  return {
    baseUrl: f.baseUrl,
    model: f.model,
    ...(apiKey === "" ? {} : { apiKey }),
    timeoutMs: Number(f.timeoutMs),
    maxInputChars: Number(f.maxInputChars),
    tokenLimit: f.tokenLimit === "" ? null : Number(f.tokenLimit),
    tariff: priced
      ? { inputPer1M: Number(f.inputPrice), outputPer1M: Number(f.outputPrice), currency: f.currency.trim() }
      : null,
  };
}

// The model settings form: reused by the first-run wizard and the Model screen.
export function ProviderForm({ onSaved, submitLabel = ru["provider.save"]! }: { onSaved?: () => void; submitLabel?: string }) {
  const core = useCore();
  const settings = useQuery({ queryKey: qk.provider, queryFn: () => core.getProviderSettings() });
  return (
    <ScreenState query={settings}>
      {settings.data && <ProviderFields settings={settings.data} onSaved={onSaved} submitLabel={submitLabel} />}
    </ScreenState>
  );
}

function ProviderFields({
  settings,
  onSaved,
  submitLabel,
}: {
  settings: ProviderSettingsDto;
  onSaved?: () => void;
  submitLabel: string;
}) {
  const core = useCore();
  const qc = useQueryClient();
  const id = useId();
  const simulator = useSimulator();
  const [form, setForm] = useState<FormState>(() => formFrom(settings, simulator !== null));
  const [apiKey, setApiKey] = useState("");
  const [warningOpen, setWarningOpen] = useState(false);

  // Both prices and the currency, or none of them: a half-filled tariff would show a wrong cost.
  const tariffIncomplete =
    (form.inputPrice !== "" || form.outputPrice !== "") &&
    (form.inputPrice === "" || form.outputPrice === "" || form.currency.trim() === "");
  const tariffSet = form.inputPrice !== "" || form.outputPrice !== "";
  // Open from the start when a tariff is saved; it opens by itself once a value appears, and never closes by itself.
  const [advancedStartsOpen] = useState(tariffSet);
  const advanced = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (tariffSet && advanced.current) advanced.current.open = true;
  }, [tariffSet]);

  const save = useMutation({
    meta: { sound: 'done' },
    mutationFn: (input: ProviderSettingsInput) => core.saveProviderSettings(input),
    onSuccess: () => {
      setApiKey("");
      void qc.invalidateQueries({ queryKey: qk.provider });
      void qc.invalidateQueries({ queryKey: qk.status });
      onSaved?.();
    },
  });

  const field = (key: keyof FormState) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (warningAccepted()) save.mutate(toInput(form, apiKey));
    else setWarningOpen(true);
  };

  const confirmWarning = () => {
    acceptWarning();
    setWarningOpen(false);
    save.mutate(toInput(form, apiKey));
  };

  return (
    <>
      <form onSubmit={submit} noValidate className="space-y-0">
        <SettingRow
          label={ru["provider.key"]}
          htmlFor={`${id}-key`}
          hint={settings.hasKey ? ru["provider.key.set"] : ru["provider.key.unset"]}
        >
          <Input
            id={`${id}-key`}
            type="password"
            autoComplete="off"
            value={apiKey}
            aria-describedby={settings.keyStorage === "memory" ? `${id}-key-note` : undefined}
            onChange={(e) => setApiKey(e.target.value)}
          />
          {settings.keyStorage === "memory" && (
            <Alert>
              <AlertDescription id={`${id}-key-note`}>{ru["provider.key.memoryOnly"]}</AlertDescription>
            </Alert>
          )}
        </SettingRow>

        <SettingRow
          label={ru["provider.baseUrl"]}
          htmlFor={`${id}-baseUrl`}
          hint={simulator !== null ? <Badge>{ru["provider.demoBadge"]}</Badge> : undefined}
        >
          <Input id={`${id}-baseUrl`} value={form.baseUrl} onChange={field("baseUrl")} />
        </SettingRow>

        <SettingRow label={ru["provider.model"]} htmlFor={`${id}-model`}>
          <Input id={`${id}-model`} value={form.model} onChange={field("model")} />
        </SettingRow>

        <NumberField
          id={`${id}-tokenLimit`}
          label={ru["provider.tokenLimit"]}
          hint={ru["provider.tokenLimit.hint"]}
          value={form.tokenLimit}
          onChange={field("tokenLimit")}
        />

        <details ref={advanced} open={advancedStartsOpen} className="border-t border-border py-5">
          <summary className="cursor-pointer text-sm font-semibold">{ru["provider.advanced"]}</summary>
          <div className="pt-1">
            <NumberField id={`${id}-timeout`} label={ru["provider.timeout"]} value={form.timeoutMs} onChange={field("timeoutMs")} />
            <NumberField id={`${id}-maxInput`} label={ru["provider.maxInput"]} value={form.maxInputChars} onChange={field("maxInputChars")} />
            <fieldset className="border-t border-border pt-5">
              <legend className="text-sm font-semibold">{ru["provider.tariff.title"]}</legend>
              <p className="mt-1 text-xs text-muted-foreground">{ru["provider.tariff.hint"]}</p>
              <NumberField id={`${id}-in`} label={ru["provider.tariff.input"]} value={form.inputPrice} onChange={field("inputPrice")} />
              <NumberField id={`${id}-out`} label={ru["provider.tariff.output"]} value={form.outputPrice} onChange={field("outputPrice")} />
              <SettingRow label={ru["provider.tariff.currency"]} htmlFor={`${id}-currency`}>
                <Input id={`${id}-currency`} value={form.currency} onChange={field("currency")} />
              </SettingRow>
              {tariffIncomplete && <p role="alert" className="pt-2 text-sm">{ru["provider.tariff.incomplete"]}</p>}
            </fieldset>
          </div>
        </details>

        {save.isError && <p role="alert" className="pb-3 text-sm">{errorText(save.error)}</p>}
        <div className="flex justify-end pt-2">
          <Button type="submit" disabled={save.isPending || tariffIncomplete} loading={save.isPending}>
            {save.isPending ? ru["provider.saving"] : submitLabel}
          </Button>
        </div>
      </form>

      <AlertDialog open={warningOpen} onOpenChange={setWarningOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ru["provider.warning.title"]}</AlertDialogTitle>
            <AlertDialogDescription>
              {simulator !== null ? ru["provider.warning.body"] : ru["provider.warning.body.app"]}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{ru["provider.warning.cancel"]}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmWarning}>{ru["provider.warning.confirm"]}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function NumberField({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: ReactNode;
  hint?: string;
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <SettingRow label={label} htmlFor={id} hint={hint && <span id={`${id}-hint`}>{hint}</span>}>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        value={value}
        onChange={onChange}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
    </SettingRow>
  );
}
