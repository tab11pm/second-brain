import { useEffect, useState, type ReactNode, type Ref } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import { Button, Logo } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { draftFrom, toSelection, type Draft } from "../../project-draft";
import { markOnboarded } from "../../onboarding";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { ProviderForm } from "../Model/ProviderForm";
import { ProjectsStep } from "./ProjectsStep";
import { SourcesStep } from "./SourcesStep";
import { SummaryStep } from "./SummaryStep";
import { discover, presetOf, presetDate, type Preset } from "./wizard";

type Step = 1 | 2;

export function Welcome() {
  const core = useCore();
  const ref = useRouteFocus();
  // Runs on mount and is not refetched: a refetch would clear the selection the user is making.
  const discovery = useQuery({
    queryKey: qk.discovery,
    queryFn: () => discover(core).then(() => true),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (!discovery.isSuccess) {
    return (
      <Frame>
        <Header titleRef={ref} title={ru["welcome.step.projects"]!} />
        <ScreenState query={discovery}>{null}</ScreenState>
      </Frame>
    );
  }
  return <Wizard />;
}

function Wizard() {
  const core = useCore();
  const simulator = useSimulator();
  const navigate = useNavigate();
  const ref = useRouteFocus();
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const provider = useQuery({ queryKey: qk.provider, queryFn: () => core.getProviderSettings() });
  const [step, setStep] = useState<Step>(1);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [presets, setPresets] = useState<Record<string, Preset>>({});
  const [connect, setConnect] = useState(false);
  const [modelSaved, setModelSaved] = useState(false);
  const [folderOpen, setFolderOpen] = useState<boolean | null>(null);

  // useRouteFocus reacts to the route only; the step change needs its own focus move.
  useEffect(() => {
    ref.current?.focus();
  }, [step, ref]);

  const list = projects.data ?? [];
  const draftOf = (p: ProjectDto): Draft => drafts[p.id] ?? draftFrom(p);
  const setDraft = (p: ProjectDto, patch: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [p.id]: { ...(all[p.id] ?? draftFrom(p)), ...patch } }));
  const presetOfProject = (p: ProjectDto): Preset => presets[p.id] ?? presetOf(draftOf(p));
  const choosePreset = (p: ProjectDto, preset: Preset) => {
    setPresets((all) => ({ ...all, [p.id]: preset }));
    if (preset === "all") setDraft(p, { mode: "all", date: "" });
    else if (preset !== "custom") setDraft(p, { mode: "date", date: presetDate(preset) });
  };
  const chosen = list.filter((p) => draftOf(p).selected);
  const undated = chosen.find((p) => draftOf(p).mode === "date" && draftOf(p).date === "");
  const modelReady = !connect || provider.data?.configured === true || modelSaved;
  // Sources are only known after load, so the disclosure stays closed until they are.
  const folderNeeded = (projects.isSuccess && list.length === 0) || (sources.data ?? []).some((s) => s.diagnostic.status !== "ok");
  const folderShown = folderOpen ?? folderNeeded;

  // The estimate and the import both read the saved selection, so leaving the period step saves all of it.
  const savePeriods = useMutation({
    meta: { sound: 'done' },
    mutationFn: () => Promise.all(list.map((p) => core.updateProjectSelection(p.id, toSelection(draftOf(p))))),
    onSuccess: () => setStep(2),
  });

  // Only this confirmed run reads the chosen sessions (J-01 step 6).
  const start = useMutation({
    meta: { sound: 'start' },
    mutationFn: async () => {
      await core.runSync();
      markOnboarded();
    },
    onSuccess: () => navigate("/status"),
  });

  const failure = savePeriods.error ?? start.error;
  const selectedCount = ru["welcome.selected"]!.replace("{n}", String(chosen.length));
  const alert = failure ? <p role="alert">{errorText(failure)}</p> : undefined;

  if (step === 1) {
    const status = chosen.length === 0
      ? ru["welcome.pickOne"]!
      : undated
        ? ru["welcome.needDate"]!.replace("{name}", undated.displayName)
        : selectedCount;
    const sourceNames = (sources.data ?? []).map((s) => s.name).join(" и ") || "AI-сессий";
    return (
      <Frame
        alert={alert}
        footer={
          <>
            <p role="status" className="min-w-0 text-sm">{status}</p>
            <Button
              disabled={chosen.length === 0 || undated !== undefined || savePeriods.isPending}
              loading={savePeriods.isPending}
              onClick={() => savePeriods.mutate()}
            >
              {ru["welcome.next"]}
            </Button>
          </>
        }
      >
        <Header
          titleRef={ref}
          title={ru["welcome.step.projects"]!}
          lead={sources.data && (simulator !== null ? ru["welcome.intro"] : ru["welcome.intro.app"])?.replace("{sources}", sourceNames)}
        />
        <ProjectsStep
          query={projects}
          sources={sources.data ?? []}
          draftOf={draftOf}
          setDraft={setDraft}
          presetOf={presetOfProject}
          choosePreset={choosePreset}
        />
        <div className="space-y-4">
          <Button
            variant="outline"
            aria-expanded={folderShown}
            aria-controls="welcome-folder"
            onClick={() => setFolderOpen(!folderShown)}
          >
            {ru["welcome.folder"]}
          </Button>
          {folderShown && (
            <div id="welcome-folder">
              <SourcesStep query={sources} />
            </div>
          )}
        </div>
      </Frame>
    );
  }

  const modelPending = !modelReady;
  return (
    <Frame
      alert={alert}
      footer={
        <>
          <p role="status" className="min-w-0 text-sm">
            {modelPending ? ru["welcome.model.saveFirst"]! : selectedCount}
          </p>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" onClick={() => setStep(1)}>
              {ru["welcome.back"]}
            </Button>
            <Button disabled={modelPending || start.isPending} loading={start.isPending} onClick={() => start.mutate()}>
              {ru["summary.start"]}
            </Button>
          </div>
        </>
      }
    >
      <Header titleRef={ref} title={ru["welcome.step.model"]!} lead={ru["welcome.model.lead"]} />
      <fieldset className="space-y-3">
        <legend className="mb-3 font-medium">{ru["welcome.model.legend"]}</legend>
        <ModelChoice
          checked={!connect}
          onChange={() => setConnect(false)}
          title={ru["welcome.model.none"]!}
          hint={ru["welcome.model.noneHint"]!}
        />
        <ModelChoice
          checked={connect}
          onChange={() => setConnect(true)}
          title={ru["welcome.model.connect"]!}
          hint={ru["welcome.model.connectHint"]!}
        />
      </fieldset>
      {connect &&
        (provider.data?.configured ? (
          <p>{ru["welcome.model.configured"]!.replace("{model}", provider.data.model)}</p>
        ) : (
          <ProviderForm onSaved={() => setModelSaved(true)} />
        ))}
      <SummaryStep projects={chosen} draftOf={draftOf} />
    </Frame>
  );
}

// The page is a scrolling column (800px) above a footer bar that never scrolls.
function Frame({ children, footer, alert }: { children?: ReactNode; footer?: ReactNode; alert?: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div className="mx-auto w-full max-w-[800px] space-y-8 px-8 py-10">{children}</div>
      </div>
      {alert && (
        <div className="shrink-0 border-t bg-background/45">
          <div className="mx-auto max-w-[800px] px-8 py-3">{alert}</div>
        </div>
      )}
      {footer && (
        <footer className="flex h-16 shrink-0 items-center border-t bg-background/45">
          <div className="mx-auto flex w-full max-w-[800px] items-center justify-between gap-4 px-8">{footer}</div>
        </footer>
      )}
    </div>
  );
}

function Header({ titleRef, title, lead }: { titleRef: Ref<HTMLHeadingElement>; title: string; lead?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="min-w-0 space-y-3">
        <h1 ref={titleRef} tabIndex={-1} className="text-[25px] font-bold leading-tight">
          {title}
        </h1>
        {lead && <p className="max-w-[560px]">{lead}</p>}
      </div>
      <Logo size={96} className="hidden shrink-0 min-[900px]:block" />
    </div>
  );
}

function ModelChoice({
  checked,
  onChange,
  title,
  hint,
}: {
  checked: boolean;
  onChange: () => void;
  title: string;
  hint: string;
}) {
  return (
    <label className="panel flex cursor-pointer gap-3 rounded-[18px] p-4 has-[:checked]:bg-selected">
      <input type="radio" name="model-choice" className="mt-1 accent-primary" checked={checked} onChange={onChange} />
      <span className="space-y-1">
        <span className="block font-medium">{title}</span>
        <span className="block text-sm text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
