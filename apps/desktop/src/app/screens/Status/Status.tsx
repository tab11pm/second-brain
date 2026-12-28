import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { Info, RefreshCw, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import type { CoreClient, CoreStatus, JobDto, ProjectDto } from "@second-brain/plugin-sdk";
import { Button, buttonVariants, cn, LiquidStepper, Spinner, type LiquidStep } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { progressingJobs, stageTotal, type StageWork, useStageWork } from "../../queue-progress";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { useWaves } from "../../sounds/use-waves";
import { type JobSummary, type StateCounts, summarize } from "./stages";

type QueueAction = { id: "toggle" | "cancelQueued" | "cancelRunning" | "retryFailed" | "runSync"; run: (c: CoreClient) => Promise<unknown> };
type Act = UseMutationResult<unknown, Error, QueueAction>;

const POLL_MS = 1000;
// Codes that point at the model or its provider, so the fix is on the model settings screen.
const MODEL_CODES = new Set([
  "auth_failed",
  "codex_not_found",
  "codex_not_logged_in",
  "codex_api_key_login",
  "codex_outdated",
  "cli_not_found",
  "cli_not_logged_in",
  "cli_api_key_login",
  "cli_outdated",
  "provider_not_configured",
  "provider_unavailable",
  "provider_rejected",
  "network_unavailable",
  "timeout",
  "invalid_output",
  "invalid_references",
]);
const ATTENTION_CODES = 3;
const PLURAL = new Intl.PluralRules("ru-RU");

// Counts use the locale's group separator, e.g. 24 883.
const fmt = (n: number) => n.toLocaleString("ru-RU");

// Russian plural from the three forms in ru.ts: 1 задание, 2 задания, 5 заданий.
function jobsWord(n: number): string {
  const form = PLURAL.select(n);
  if (form === "one") return ru["status.attention.jobs.one"]!;
  if (form === "few") return ru["status.attention.jobs.few"]!;
  return ru["status.attention.jobs.many"]!;
}

// The error text without its final full stop, as the attention line reads it.
const errorLabel = (code: string) => (ru[`error.${code}`] ?? code).replace(/\.$/, "");

const INVALID_OUTPUT_REASONS = new Set(["not_json", "truncated", "stream", "no_answer", "too_large"]);

// Why an invalid answer failed, from the safe details only: a reason and schema paths, never answer text.
function failureReason(error: JobDto["error"]): string | null {
  if (error?.code !== "invalid_output") return null;
  const reason = error.details?.reason;
  if (reason === "schema") {
    const paths = Array.isArray(error.details?.paths) ? error.details.paths.filter((p): p is string => typeof p === "string") : [];
    return paths.length > 0 ? ru["error.invalid_output.schema"]!.replace("{paths}", paths.join(", ")) : ru["error.invalid_output.schema.none"]!;
  }
  if (typeof reason === "string" && INVALID_OUTPUT_REASONS.has(reason)) return ru[`error.invalid_output.${reason}`]!;
  return null;
}

function whenText(iso: string, now: Date): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return ru["status.when.today"]!.replace("{time}", time);
  if (d.toDateString() === yesterday.toDateString()) return ru["status.when.yesterday"]!.replace("{time}", time);
  const date = d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return ru["status.when.date"]!.replace("{date}", date).replace("{time}", time);
}

export function Status() {
  const ref = useRouteFocus();
  const core = useCore();
  const qc = useQueryClient();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: POLL_MS });
  const jobs = useQuery({ queryKey: qk.jobs, queryFn: () => core.listJobs(), refetchInterval: POLL_MS });
  const projects = useQuery({ queryKey: qk.projects, queryFn: () => core.listProjects() });
  const simulator = useSimulator();
  // One mutation runs every queue action; each one refreshes the status and the job list.
  const act = useMutation({
    // Only a manual sync sounds (it starts work); pause, cancel and retry stay silent.
    meta: { sound: (action: unknown) => ((action as QueueAction).id === "runSync" ? "start" : undefined) },
    mutationFn: (action: QueueAction) => action.run(core),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.status });
      void qc.invalidateQueries({ queryKey: qk.jobs });
    },
  });
  const summary = useMemo(() => (jobs.data ? summarize(jobs.data) : null), [jobs.data]);
  const data = status.data && summary ? { status: status.data, summary } : null;
  const work = useStageWork(status.data);
  return (
    <div className="panel-read flex min-h-0 flex-1 flex-col overflow-auto rounded-[18px]">
      <div className="mx-auto flex w-full max-w-[900px] flex-col gap-7 px-8 py-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <h1 ref={ref} tabIndex={-1} className="text-[25px] leading-tight font-bold tracking-[-0.025em]">
              {ru["nav.status"]}
            </h1>
            {data && <Summary status={data.status} summary={data.summary} />}
            {simulator !== null && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Info aria-hidden="true" className="size-3.5 shrink-0" />
                {ru["status.demo"]}
              </p>
            )}
          </div>
          {data && <QueueButtons status={data.status} act={act} />}
        </div>
        {act.isError && <p role="alert">{errorText(act.error)}</p>}
        <ScreenState query={status}>
          <ScreenState query={jobs}>
            {data && <Body status={data.status} summary={data.summary} projects={projects.data ?? []} act={act} work={work} />}
          </ScreenState>
        </ScreenState>
      </div>
    </div>
  );
}

function leadText(status: CoreStatus, s: JobSummary): string {
  const remaining = progressingJobs(status);
  if (status.paused) return ru["status.queue.paused"]!;
  if (s.totals.failed > 0) return ru["status.lead.failed"]!.replace("{value}", fmt(s.totals.failed));
  if (remaining > 0) return ru["status.lead.working"]!.replace("{value}", fmt(remaining));
  if (s.blockedProvider > 0) return ru["status.lead.noProvider"]!;
  if (s.blockedBudget > 0) return ru["status.lead.budget"]!;
  if (s.blockedQuota > 0) return ru["status.lead.quota"]!;
  if (s.total === 0) return ru["status.lead.empty"]!;
  return ru["status.lead.done"]!;
}

function Summary({ status, summary }: { status: CoreStatus; summary: JobSummary }) {
  const working = !status.paused && progressingJobs(status) > 0;
  const lastImport =
    status.lastImportAt === null
      ? ru["status.lastImport.never"]!
      : new Date(status.lastImportAt).toLocaleString("ru-RU");
  return (
    <>
      <p className="flex items-center gap-2 text-[17px] font-semibold">
        {working && <Spinner className="size-4 shrink-0" />}
        {leadText(status, summary)}
      </p>
      <p className="text-sm text-muted-foreground">{ru["status.lastImport"]!.replace("{value}", lastImport)}</p>
    </>
  );
}

function QueueButtons({ status, act }: { status: CoreStatus; act: Act }) {
  const busy = (id: QueueAction["id"]) => act.isPending && act.variables?.id === id;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        disabled={act.isPending}
        loading={busy("toggle")}
        onClick={() => act.mutate({ id: "toggle", run: (c) => (status.paused ? c.resumeQueue() : c.pauseQueue()) })}
      >
        {status.paused ? ru["status.resume"] : ru["status.pause"]}
      </Button>
      <Button
        variant="outline"
        disabled={act.isPending}
        loading={busy("runSync")}
        onClick={() => act.mutate({ id: "runSync", run: (c) => c.runSync() })}
      >
        <RefreshCw aria-hidden="true" />
        {ru["status.runSync"]}
      </Button>
    </div>
  );
}

function Body({
  status,
  summary,
  projects,
  act,
  work,
}: {
  status: CoreStatus;
  summary: JobSummary;
  projects: ProjectDto[];
  act: Act;
  work: StageWork;
}) {
  const imports = summary.byType.import;
  const cards = summary.byType.card;
  const importTotal = stageTotal(imports);
  const cardTotal = stageTotal(cards);
  // The same stage work that lights the stepper and the menu bars: the waves follow what the screen shows as work.
  useWaves(work.collect || work.index || work.ai);
  const steps: LiquidStep[] = [
    {
      label: ru["status.stage.collect"]!,
      done: imports.succeeded,
      total: importTotal,
      active: work.collect,
      value: fmt(imports.succeeded),
      caption: importTotal > 0 ? ru["status.caption.sessions"]! : ru["status.progress.none"]!,
    },
    {
      label: ru["status.stage.index"]!,
      // Messages are written in the same transaction as each page of their session import (core import-session.ts),
      // and search reads them straight from that table, so the index follows the import's fraction.
      done: imports.succeeded,
      total: importTotal,
      active: work.index,
      value: fmt(status.counts.messages),
      caption:
        status.counts.messages > 0
          ? ru["status.caption.messages"]!
          : importTotal > imports.succeeded
            ? ru["status.progress.waiting"]!
            : ru["status.progress.none"]!,
    },
    {
      label: ru["status.stage.ai"]!,
      done: cards.succeeded,
      total: cardTotal,
      active: work.ai,
      value: fmt(cards.succeeded),
      caption: cardTotal > 0 ? ru["status.caption.cardsOf"]!.replace("{total}", fmt(cardTotal)) : ru["status.progress.none"]!,
    },
  ];
  return (
    <>
      <LiquidStepper steps={steps} />
      <Attention summary={summary} act={act} now={new Date()} />
      <section aria-labelledby="status-jobs" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="status-jobs" className="text-[15px] font-bold">
            {ru["status.jobs.title"]}
          </h2>
          <JobActions summary={summary} act={act} />
        </div>
        <RecentJobs jobs={summary.recent} projects={projects} />
      </section>
      <StagesTable summary={summary} />
    </>
  );
}

function Attention({ summary, act, now }: { summary: JobSummary; act: Act; now: Date }) {
  const failed = summary.totals.failed;
  const blocked = summary.blockedProvider + summary.blockedBudget + summary.blockedQuota;
  if (failed === 0 && blocked === 0) return null;
  const shown = summary.failedGroups.slice(0, ATTENTION_CODES);
  const hidden = summary.failedGroups.length - shown.length;
  const retryBusy = act.isPending && act.variables?.id === "retryFailed";
  const needsModel = summary.failedGroups.some((g) => MODEL_CODES.has(g.code));
  // Text priority: not configured, budget, then the subscription limit.
  const blockedText =
    summary.blockedProvider > 0
      ? ru["status.blocked.provider_not_configured"]!
      : summary.blockedBudget > 0
        ? ru["status.blocked.budget_exhausted"]!
        : ru["status.blocked.quota_exhausted"]!;
  return (
    <section aria-label={ru["status.attention.label"]!} className="space-y-3">
      {failed > 0 && (
        <div className="flex flex-wrap items-start gap-3.5 rounded-[18px] border border-destructive/40 bg-destructive/10 px-4 py-3.5">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1 basis-[280px] space-y-1">
            <p className="text-[14.5px] font-semibold">{ru["status.attention.failedTitle"]}</p>
            <ul className="space-y-0.5 text-sm">
              {shown.map((g) => (
                <li key={g.code}>
                  {`${withReason(errorLabel(g.code), failureReason(g.error))}: ${fmt(g.count)} ${jobsWord(g.count)}, ${ru["status.attention.lastRun"]!.replace("{when}", whenText(g.last, now))}`}{" "}
                  · <span className="text-muted-foreground">{g.code}</span>
                </li>
              ))}
              {hidden > 0 && <li className="text-muted-foreground">{ru["status.attention.more"]!.replace("{value}", fmt(hidden))}</li>}
            </ul>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={act.isPending}
              loading={retryBusy}
              onClick={() => act.mutate({ id: "retryFailed", run: (c) => c.retryFailed() })}
            >
              {ru["status.retryFailed"]}
            </Button>
            {needsModel && (
              <Link to="/settings/model" className={buttonVariants({ variant: "default", size: "sm" })}>
                {ru["status.attention.checkModel"]}
              </Link>
            )}
          </div>
        </div>
      )}
      {blocked > 0 && (
        <div className="flex flex-wrap items-center gap-3.5 rounded-[18px] border border-control-border bg-secondary px-4 py-3.5">
          <p className="min-w-0 flex-1 basis-[280px] text-[14.5px] font-semibold">
            {`${blockedText}. ${ru["status.waiting.cards"]!.replace("{value}", fmt(blocked))}`}
          </p>
          {summary.blockedQuota > 0 && summary.blockedProvider === 0 && summary.blockedBudget === 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={act.isPending}
              loading={retryBusy}
              onClick={() => act.mutate({ id: "retryFailed", run: (c) => c.retryFailed() })}
            >
              {ru["status.quota.retry"]}
            </Button>
          )}
          <Link to="/settings/model" className={buttonVariants({ variant: "default", size: "sm" })}>
            {ru["status.blocked.link"]}
          </Link>
        </div>
      )}
    </section>
  );
}

function JobActions({ summary, act }: { summary: JobSummary; act: Act }) {
  const busy = (id: QueueAction["id"]) => act.isPending && act.variables?.id === id;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={act.isPending || summary.totals.queued === 0}
        loading={busy("cancelQueued")}
        onClick={() => act.mutate({ id: "cancelQueued", run: (c) => c.cancelQueued() })}
      >
        {ru["status.cancelQueued"]}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={act.isPending || summary.totals.running === 0}
        loading={busy("cancelRunning")}
        onClick={() => act.mutate({ id: "cancelRunning", run: (c) => c.cancelRunning() })}
      >
        {ru["status.cancelRunning"]}
      </Button>
    </div>
  );
}

function RecentJobs({ jobs, projects }: { jobs: JobDto[]; projects: ProjectDto[] }) {
  const names = new Map(projects.map((p) => [p.id, p.displayName]));
  if (jobs.length === 0) return <p className="text-sm text-muted-foreground">{ru["status.jobs.none"]}</p>;
  return (
    <ul>
      {jobs.map((j) => (
        <li
          key={j.id}
          className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-control-border py-2.5 text-sm"
        >
          <span className="min-w-0 flex-1 basis-[200px]">
            {ru[j.type === "import" ? "status.job.import" : "status.job.card"]}
          </span>
          <span className="basis-[130px] truncate text-muted-foreground">{names.get(j.projectId) ?? "—"}</span>
          <span className={cn("basis-[210px]", j.state === "failed" && "text-destructive")}>{jobStateText(j)}</span>
          <time dateTime={j.updatedAt} className="w-12 shrink-0 text-right text-muted-foreground">
            {new Date(j.updatedAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
          </time>
        </li>
      ))}
    </ul>
  );
}

// The label with the reason in parentheses, when there is one.
const withReason = (label: string, reason: string | null) => (reason ? `${label.replace(/\.$/, "")} (${reason})` : label);

function jobStateText(j: JobDto): string {
  if (j.state !== "failed") return ru[`status.state.${j.state}`]!;
  const reason = j.error ? withReason(ru[`error.${j.error.code}`] ?? j.error.code, failureReason(j.error)) : null;
  const attempt = ru["status.job.attempt"]!.replace("{value}", String(j.attempts));
  return [ru["status.state.failed"], reason, attempt].filter(Boolean).join(" · ");
}

// Stage rows: the queue of each job type. Waiting includes cards held back by a missing model.
function StagesTable({ summary }: { summary: JobSummary }) {
  const rows: { label: string; counts: StateCounts }[] = [
    { label: ru["status.stage.collect"]!, counts: summary.byType.import },
    { label: ru["status.stage.ai"]!, counts: summary.byType.card },
  ];
  const cell = (n: number) => cn("py-2.5 text-right tabular-nums", n === 0 && "text-muted-foreground");
  const later = summary.totals.retry_wait > 0 ? ru["status.stages.retryLater"]!.replace("{value}", fmt(summary.totals.retry_wait)) : null;
  const cancelled = summary.totals.cancelled > 0 ? ru["status.stages.cancelled"]!.replace("{value}", fmt(summary.totals.cancelled)) : null;
  const notes = [later, cancelled].filter((x): x is string => x !== null);
  return (
    <section aria-labelledby="status-stages" className="space-y-2">
      <h2 id="status-stages" className="text-[15px] font-bold">
        {ru["status.stages.title"]}
      </h2>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-muted-foreground">
            <th scope="col" className="py-2 text-left font-medium">{ru["status.stages.col.stage"]}</th>
            <th scope="col" className="py-2 text-right font-medium">{ru["status.stages.col.queued"]}</th>
            <th scope="col" className="py-2 text-right font-medium">{ru["status.stages.col.running"]}</th>
            <th scope="col" className="py-2 text-right font-medium">{ru["status.stages.col.done"]}</th>
            <th scope="col" className="py-2 text-right font-medium">{ru["status.stages.col.failed"]}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-control-border">
              <th scope="row" className="py-2.5 text-left font-normal">{r.label}</th>
              <td className={cell(r.counts.queued)}>{fmt(r.counts.queued)}</td>
              <td className={cell(r.counts.running)}>{fmt(r.counts.running)}</td>
              <td className={cell(r.counts.succeeded)}>{fmt(r.counts.succeeded)}</td>
              <td className={cell(r.counts.failed)}>{fmt(r.counts.failed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {notes.length > 0 && <p className="text-sm text-muted-foreground">{notes.join(" · ")}</p>}
    </section>
  );
}
