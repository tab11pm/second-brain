import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import type { ProjectDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { draftFrom, toSelection, type Draft } from "../../project-draft";
import { markOnboarded } from "../../onboarding";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { ProviderForm } from "../Model/ProviderForm";
import { PeriodStep } from "./PeriodStep";
import { ProjectsStep } from "./ProjectsStep";
import { SourcesStep } from "./SourcesStep";
import { SummaryStep } from "./SummaryStep";
import { discover } from "./wizard";

type Step = 1 | 2 | 3 | 4 | 5;
const LAST_STEP = 5;

const stepOf = (n: Step) => ru["welcome.stepOf"]!.replace("{n}", String(n)).replace("{total}", String(LAST_STEP));

export function Welcome() {
  const ref = useRouteFocus();
  const core = useCore();
  const simulator = useSimulator();
  // Runs on mount and is not refetched: a refetch would clear the selection the user is making.
  const discovery = useQuery({
    queryKey: qk.discovery,
    queryFn: () => discover(core).then(() => true),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  return (
    <section className="space-y-6">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.welcome"]}
      </h1>
      <p className="max-w-2xl">{simulator !== null ? ru["welcome.intro"] : ru["welcome.intro.app"]}</p>
      <ScreenState query={discovery}>
        <Wizard />
      </ScreenState>
    </section>
  );
}

function Wizard() {
  const core = useCore();
  const navigate = useNavigate();
  const sources = useQuery({ queryKey: qk.sources, queryFn: () => core.listSources() });
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const [step, setStep] = useState<Step>(1);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  const list = projects.data ?? [];
  const draftOf = (p: ProjectDto): Draft => drafts[p.id] ?? draftFrom(p);
  const setDraft = (p: ProjectDto, patch: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [p.id]: { ...(all[p.id] ?? draftFrom(p)), ...patch } }));
  const chosen = list.filter((p) => draftOf(p).selected);
  const periodsComplete = chosen.every((p) => draftOf(p).mode === "all" || draftOf(p).date !== "");

  // The estimate and the import both read the saved selection, so leaving the period step saves all of it.
  const savePeriods = useMutation({
    mutationFn: () => Promise.all(list.map((p) => core.updateProjectSelection(p.id, toSelection(draftOf(p))))),
    onSuccess: () => setStep(4),
  });

  // Only this confirmed run reads the chosen sessions (J-01 step 6).
  const start = useMutation({
    mutationFn: async () => {
      await core.runSync();
      markOnboarded();
    },
    onSuccess: () => navigate("/status"),
  });

  const failure = savePeriods.error ?? start.error;

  return (
    <div className="space-y-6 rounded-md border bg-card p-6">
      <p role="status">{stepOf(step)}</p>
      <h2 className="text-xl font-semibold">{ru[`welcome.step.${step}`]}</h2>

      {step === 1 && <SourcesStep query={sources} />}
      {step === 2 && <ProjectsStep query={projects} sources={sources.data ?? []} draftOf={draftOf} setDraft={setDraft} />}
      {step === 3 && <PeriodStep projects={chosen} draftOf={draftOf} setDraft={setDraft} />}
      {step === 4 && <ModelStep onNext={() => setStep(5)} />}
      {step === 5 && (
        <SummaryStep
          projects={chosen}
          draftOf={draftOf}
          starting={start.isPending}
          onStart={() => start.mutate()}
        />
      )}

      {failure && <p role="alert">{errorText(failure)}</p>}
      <div className="flex gap-2">
        {step > 1 && (
          <Button variant="outline" onClick={() => setStep((step - 1) as Step)}>
            {ru["welcome.back"]}
          </Button>
        )}
        {step < 4 && (
          <Button
            disabled={savePeriods.isPending || (step === 3 && !periodsComplete)}
            onClick={() => (step === 3 ? savePeriods.mutate() : setStep((step + 1) as Step))}
          >
            {ru["welcome.next"]}
          </Button>
        )}
      </div>
    </div>
  );
}

function ModelStep({ onNext }: { onNext: () => void }) {
  const [configuring, setConfiguring] = useState(false);
  return (
    <div className="space-y-6">
      <p>{ru["welcome.model.hint"]}</p>
      {configuring ? (
        <ProviderForm onSaved={onNext} />
      ) : (
        <div>
          <Button onClick={() => setConfiguring(true)}>{ru["welcome.setupModel"]}</Button>
        </div>
      )}
      <div>
        <Button variant="outline" onClick={onNext}>
          {ru["welcome.skipModel"]}
        </Button>
      </div>
    </div>
  );
}
