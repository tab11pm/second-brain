import { useId, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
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
  Label,
} from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";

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

  const save = useMutation({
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

  // Both prices and the currency, or none of them: a half-filled tariff would show a wrong cost.
  const tariffIncomplete =
    (form.inputPrice !== "" || form.outputPrice !== "") &&
    (form.inputPrice === "" || form.outputPrice === "" || form.currency.trim() === "");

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
      <form onSubmit={submit} noValidate className="max-w-xl space-y-5 rounded-md border bg-card p-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Label htmlFor={`${id}-baseUrl`}>{ru["provider.baseUrl"]}</Label>
            {simulator !== null && <Badge>{ru["provider.demoBadge"]}</Badge>}
          </div>
          <Input id={`${id}-baseUrl`} value={form.baseUrl} onChange={field("baseUrl")} />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-key`}>{ru["provider.key"]}</Label>
          <Input
            id={`${id}-key`}
            type="password"
            autoComplete="off"
            value={apiKey}
            aria-describedby={settings.keyStorage === "memory" ? `${id}-key-note` : undefined}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <p className="text-sm">{settings.hasKey ? ru["provider.key.set"] : ru["provider.key.unset"]}</p>
          {settings.keyStorage === "memory" && (
            <Alert>
              <AlertDescription id={`${id}-key-note`}>{ru["provider.key.memoryOnly"]}</AlertDescription>
            </Alert>
          )}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${id}-model`}>{ru["provider.model"]}</Label>
          <Input id={`${id}-model`} value={form.model} onChange={field("model")} />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField id={`${id}-timeout`} label={ru["provider.timeout"]} value={form.timeoutMs} onChange={field("timeoutMs")} />
          <NumberField
            id={`${id}-maxInput`}
            label={ru["provider.maxInput"]}
            value={form.maxInputChars}
            onChange={field("maxInputChars")}
          />
        </div>

        <NumberField
          id={`${id}-tokenLimit`}
          label={ru["provider.tokenLimit"]}
          hint={ru["provider.tokenLimit.hint"]}
          value={form.tokenLimit}
          onChange={field("tokenLimit")}
        />

        <fieldset className="space-y-3 rounded-md border p-4">
          <legend className="px-1 text-sm font-medium">{ru["provider.tariff.title"]}</legend>
          <p className="text-sm text-muted-foreground">{ru["provider.tariff.hint"]}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <NumberField id={`${id}-in`} label={ru["provider.tariff.input"]} value={form.inputPrice} onChange={field("inputPrice")} />
            <NumberField id={`${id}-out`} label={ru["provider.tariff.output"]} value={form.outputPrice} onChange={field("outputPrice")} />
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-currency`}>{ru["provider.tariff.currency"]}</Label>
              <Input id={`${id}-currency`} value={form.currency} onChange={field("currency")} />
            </div>
          </div>
          {tariffIncomplete && <p role="alert">{ru["provider.tariff.incomplete"]}</p>}
        </fieldset>

        {save.isError && <p role="alert">{errorText(save.error)}</p>}
        <Button type="submit" disabled={save.isPending || tariffIncomplete}>
          {save.isPending ? ru["provider.saving"] : submitLabel}
        </Button>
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
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        value={value}
        onChange={onChange}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
