import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SbError,
  type CoreClient,
  type ModelOption,
  type ProviderOptionDto,
  type ProviderSettingsDto,
  type ProviderSettingsInput,
} from "@second-brain/plugin-sdk";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { SettingRow } from "../Settings/SettingRow";
import { ModelChoice } from "../shared/ModelChoice";

const WARNING_KEY = "sb-cloud-warning-accepted";
const CODEX_ID = "codex-provider";
const OPENAI_ID = "openai-compatible";
const DEMO_BASE_URL = "https://demo.invalid/v1";
// The demo provider serves this one model (fake-llm /models); the form cannot be saved with an empty model.
const DEMO_MODEL = "demo-model";
// Radix items cannot have an empty value, so the two special choices get marker values.
const DEFAULT_MODEL = "__default__";
const OTHER_MODEL = "__other__";

type ModelsQuery = Parameters<CoreClient["listModels"]>[0];
// The list of one provider; it is shown only while that provider is the one chosen.
interface ModelList {
  pluginId: string;
  loading: boolean;
  models: ModelOption[];
  error: string | null;
}

// The API-key provider keeps the original key; every other provider accepts the warning on its own.
const warningKeyFor = (id: string): string => (id === "" || id === OPENAI_ID ? WARNING_KEY : `${WARNING_KEY}:${id}`);

// Blocked storage means the warning is asked again next time, which is the safe side.
function warningAccepted(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function acceptWarning(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Not stored: the warning is shown again.
  }
}

interface FormState {
  baseUrl: string;
  model: string;
  timeoutMs: string;
  maxInputChars: string;
  parallelRequests: string;
  tokenLimit: string;
  inputPrice: string;
  outputPrice: string;
  currency: string;
  executablePath: string;
}

type Settings = ProviderOptionDto["settings"];

// The demo defaults fill only the API-key form; a provider without a key gets exactly what it was saved with.
function formFrom(s: Settings, demo: boolean): FormState {
  return {
    baseUrl: s.baseUrl === "" && demo ? DEMO_BASE_URL : s.baseUrl,
    model: s.model === "" && demo ? DEMO_MODEL : s.model,
    executablePath: s.executablePath,
    timeoutMs: String(s.timeoutMs),
    maxInputChars: String(s.maxInputChars),
    parallelRequests: String(s.parallelRequests),
    tokenLimit: s.tokenLimit === null ? "" : String(s.tokenLimit),
    inputPrice: s.tariff ? String(s.tariff.inputPer1M) : "",
    outputPrice: s.tariff ? String(s.tariff.outputPer1M) : "",
    currency: s.tariff?.currency ?? "USD",
  };
}

interface Target {
  id: string;
  // Only sent with a choice on screen: an omitted id means the active provider, as before.
  multi: boolean;
  // auth "none": no key, no URL and no tariff; the path to the program is sent instead.
  none: boolean;
}

// The key is sent only when typed: an omitted key keeps the one already in memory.
function toInput(f: FormState, apiKey: string, t: Target): ProviderSettingsInput {
  const priced = f.inputPrice !== "" || f.outputPrice !== "";
  return {
    ...(t.multi ? { pluginId: t.id } : {}),
    baseUrl: t.none ? "" : f.baseUrl,
    model: f.model,
    ...(t.none ? { executablePath: f.executablePath } : apiKey === "" ? {} : { apiKey }),
    timeoutMs: Number(f.timeoutMs),
    maxInputChars: Number(f.maxInputChars),
    parallelRequests: Number(f.parallelRequests),
    tokenLimit: f.tokenLimit === "" ? null : Number(f.tokenLimit),
    tariff: !t.none && priced
      ? { inputPer1M: Number(f.inputPrice), outputPer1M: Number(f.outputPrice), currency: f.currency.trim() }
      : null,
  };
}

// The active provider is kept; a never-configured form starts on Codex when it is listed.
function initialProviderId(s: ProviderSettingsDto): string {
  const listed = s.providers.map((p) => p.id);
  if (s.pluginId !== "" && listed.includes(s.pluginId)) return s.pluginId;
  if (listed.includes(CODEX_ID)) return CODEX_ID;
  return listed[0] ?? s.pluginId;
}

function choiceLabel(p: ProviderOptionDto): string {
  if (p.id === CODEX_ID) return ru["provider.choice.codex"]!;
  if (p.id === OPENAI_ID) return ru["provider.choice.openai"]!;
  return p.name;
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
  // Codex first; the others keep the order the core gave them.
  const options = [...settings.providers.filter((p) => p.id === CODEX_ID), ...settings.providers.filter((p) => p.id !== CODEX_ID)];
  const multi = options.length > 1;
  const [selectedId, setSelectedId] = useState(() => initialProviderId(settings));
  const option = options.find((p) => p.id === selectedId);
  const none = option?.auth === "none";
  const isCodex = selectedId === CODEX_ID;
  const executable = option?.executable ?? "";
  const hasKey = option?.hasKey ?? settings.hasKey;
  const target: Target = { id: selectedId, multi, none };
  const [form, setForm] = useState<FormState>(() => formFrom(option?.settings ?? settings, simulator !== null && !none));
  const [apiKey, setApiKey] = useState("");
  const [warningOpen, setWarningOpen] = useState(false);
  const [otherModel, setOtherModel] = useState(false);

  // Lists come from the core for unsaved values and nothing is stored. Only the latest request counts, and it
  // counts only while its provider is chosen. The typed key is never kept here or in a query key.
  const [modelList, setModelList] = useState<ModelList | null>(null);
  const listSeq = useRef(0);
  const loadModels = useCallback(
    (req: ModelsQuery) => {
      const seq = ++listSeq.current;
      const finish = (models: ModelOption[], error: string | null) => {
        if (seq === listSeq.current) setModelList({ pluginId: req.pluginId, loading: false, models, error });
      };
      setModelList({ pluginId: req.pluginId, loading: true, models: [], error: null });
      core.listModels(req).then(
        (r) => finish(r.ok ? r.models : [], r.ok ? null : errorText(new SbError(r.error))),
        (e: unknown) => finish([], errorText(e)),
      );
    },
    [core],
  );
  // Codex lists when chosen; an API provider lists when its key is saved, from the saved address.
  const savedBaseUrl = option?.settings.baseUrl ?? "";
  const savedPath = option?.settings.executablePath ?? "";
  const autoList = option !== undefined && (none || (hasKey && savedBaseUrl !== ""));
  useEffect(() => {
    if (autoList) loadModels({ pluginId: selectedId, baseUrl: savedBaseUrl, executablePath: savedPath });
  }, [autoList, selectedId, savedBaseUrl, savedPath, loadModels]);
  const current = modelList?.pluginId === selectedId ? modelList : null;
  const models = current && !current.loading && current.error === null ? current.models : [];
  // Typed but not saved: the button sends these values once, on click.
  const typedChanged = apiKey !== "" || form.baseUrl !== savedBaseUrl || form.executablePath !== savedPath;
  const reload = () =>
    loadModels({
      pluginId: selectedId,
      baseUrl: none ? "" : form.baseUrl,
      executablePath: none ? form.executablePath : "",
      apiKey: apiKey === "" ? undefined : apiKey,
    });

  // Both prices and the currency, or none of them: a half-filled tariff would show a wrong cost.
  const tariffIncomplete =
    !none &&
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

  // Switching loads that provider's own saved values and drops what was typed for the other one.
  const choose = (next: string) => {
    const p = options.find((o) => o.id === next);
    setSelectedId(next);
    setForm(formFrom(p?.settings ?? settings, simulator !== null && p?.auth !== "none"));
    setApiKey("");
    setOtherModel(false);
  };

  const pickModel = (value: string) => {
    setOtherModel(value === OTHER_MODEL);
    if (value !== OTHER_MODEL) setForm((f) => ({ ...f, model: value === DEFAULT_MODEL ? "" : value }));
  };

  // Arrow keys move and select, as in a native radio group.
  const onChoiceKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.id === selectedId);
    const nextAt = (at + step + options.length) % options.length;
    const radios = e.currentTarget.closest("fieldset")?.querySelectorAll("input[type=radio]");
    (radios?.[nextAt] as HTMLInputElement | undefined)?.focus();
    choose(options[nextAt]!.id);
  };

  const field = (key: keyof FormState) => (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  // A saved model the list does not have is still offered, so the choice never changes by itself. Text typed under
  // "Другая…" is not an option.
  const shown =
    otherModel || form.model === "" || models.some((m) => m.id === form.model)
      ? models
      : [{ id: form.model, name: form.model }, ...models];
  const showReload = option !== undefined && (typedChanged || current !== null);
  const modelHint = (
    <>
      {none && <span className="block">{isCodex ? ru["provider.model.optional"] : ru["provider.model.optional.generic"]}</span>}
      {current?.loading && <span className="block">{ru["provider.models.loading"]}</span>}
      {current?.error && <span className="block">{current.error}</span>}
      {current && !current.loading && models.length === 0 && <span className="block">{ru["provider.models.manualHint"]}</span>}
    </>
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (warningAccepted(warningKeyFor(selectedId))) save.mutate(toInput(form, apiKey, target));
    else setWarningOpen(true);
  };

  const confirmWarning = () => {
    acceptWarning(warningKeyFor(selectedId));
    setWarningOpen(false);
    save.mutate(toInput(form, apiKey, target));
  };

  return (
    <>
      <form onSubmit={submit} noValidate className="space-y-0">
        {multi && (
          <fieldset className="space-y-3 pb-5">
            <legend className="mb-3 font-medium">{ru["provider.choice"]}</legend>
            {options.map((p) => (
              <ModelChoice
                key={p.id}
                name={`${id}-provider`}
                value={p.id}
                checked={p.id === selectedId}
                onChange={() => choose(p.id)}
                onKeyDown={onChoiceKey}
                title={choiceLabel(p)}
              />
            ))}
          </fieldset>
        )}

        {!none && (
          <SettingRow
            label={ru["provider.key"]}
            htmlFor={`${id}-key`}
            hint={<span id={`${id}-key-hint`}>{hasKey ? ru["provider.key.set"] : ru["provider.key.unset"]}</span>}
          >
            <Input
              id={`${id}-key`}
              type="password"
              autoComplete="off"
              value={apiKey}
              // The mask is a placeholder only: the key itself never reaches the page.
              placeholder={hasKey ? ru["provider.key.savedMask"] : undefined}
              aria-describedby={[`${id}-key-hint`, settings.keyStorage === "memory" ? `${id}-key-note` : ""].filter(Boolean).join(" ")}
              onChange={(e) => setApiKey(e.target.value)}
            />
            {settings.keyStorage === "memory" && (
              <Alert>
                <AlertDescription id={`${id}-key-note`}>{ru["provider.key.memoryOnly"]}</AlertDescription>
              </Alert>
            )}
          </SettingRow>
        )}

        {!none && (
          <SettingRow
            label={ru["provider.baseUrl"]}
            htmlFor={`${id}-baseUrl`}
            hint={simulator !== null ? <Badge>{ru["provider.demoBadge"]}</Badge> : undefined}
          >
            <Input id={`${id}-baseUrl`} value={form.baseUrl} onChange={field("baseUrl")} />
          </SettingRow>
        )}

        <SettingRow label={ru["provider.model"]} htmlFor={`${id}-model`} hint={none || current ? modelHint : undefined}>
          {models.length > 0 ? (
            <>
              <Select value={otherModel ? OTHER_MODEL : form.model || (none ? DEFAULT_MODEL : "")} onValueChange={pickModel}>
                <SelectTrigger id={`${id}-model`}>
                  <SelectValue placeholder={ru["provider.model.placeholder"]} />
                </SelectTrigger>
                <SelectContent>
                  {none && <SelectItem value={DEFAULT_MODEL}>{isCodex ? ru["provider.model.default"] : ru["provider.model.default.generic"]}</SelectItem>}
                  {shown.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}
                    </SelectItem>
                  ))}
                  <SelectItem value={OTHER_MODEL}>{ru["provider.model.other"]}</SelectItem>
                </SelectContent>
              </Select>
              {otherModel && <Input aria-label={ru["provider.model.manual"]} value={form.model} onChange={field("model")} />}
            </>
          ) : (
            <Input id={`${id}-model`} value={form.model} onChange={field("model")} />
          )}
          {showReload && (
            <Button type="button" variant="outline" loading={current?.loading} disabled={current?.loading} onClick={reload}>
              {current ? ru["provider.models.reload"] : ru["provider.models.load"]}
            </Button>
          )}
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
            {executable !== "" && (
              <SettingRow
                label={isCodex ? ru["provider.path"] : ru["provider.path.generic"]}
                htmlFor={`${id}-path`}
                hint={isCodex ? ru["provider.path.hint"] : ru["provider.path.hint.generic"]}
              >
                <Input id={`${id}-path`} value={form.executablePath} onChange={field("executablePath")} />
              </SettingRow>
            )}
            <NumberField id={`${id}-timeout`} label={ru["provider.timeout"]} value={form.timeoutMs} onChange={field("timeoutMs")} />
            <NumberField id={`${id}-maxInput`} label={ru["provider.maxInput"]} value={form.maxInputChars} onChange={field("maxInputChars")} />
            <NumberField
              id={`${id}-parallel`}
              label={ru["provider.parallel"]}
              hint={ru["provider.parallel.hint"]}
              value={form.parallelRequests}
              onChange={field("parallelRequests")}
            />
            {!none && (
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
            )}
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
              {isCodex
                ? ru["provider.warning.body.codex"]
                : none
                  ? ru["provider.warning.body.plugin"]!.replace("{name}", option?.name ?? "")
                  : simulator !== null
                  ? ru["provider.warning.body"]
                  : ru["provider.warning.body.app"]}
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
