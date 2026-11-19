import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CirclePause, CirclePlay, Info } from "lucide-react";
import type { CoreClient, CoreStatus, JobDto } from "@second-brain/plugin-sdk";
import { Button, DetailsCard, type DetailsRow } from "@second-brain/ui";
import { useCore, useSimulator } from "../../core-context";
import { detailsText } from "../../details-text";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { Background } from "./Background";
import { Stages } from "./Stages";

const POLL_MS = 1000;

export function Status() {
  const ref = useRouteFocus();
  const core = useCore();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: POLL_MS });
  const jobs = useQuery({ queryKey: qk.jobs, queryFn: () => core.listJobs(), refetchInterval: POLL_MS });
  const simulator = useSimulator();
  return (
    <section className="space-y-6">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.status"]}
      </h1>
      {simulator !== null && (
        <p className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm text-muted-foreground">
          <Info aria-hidden="true" className="size-4 shrink-0" />
          {ru["status.demo"]}
        </p>
      )}
      <ScreenState query={status}>
        <ScreenState query={jobs}>
          {status.data && jobs.data && <Body status={status.data} jobs={jobs.data} />}
        </ScreenState>
      </ScreenState>
    </section>
  );
}

function Body({ status, jobs }: { status: CoreStatus; jobs: JobDto[] }) {
  const core = useCore();
  const qc = useQueryClient();
  // One mutation runs every queue action; each one refreshes the status and the job list.
  const act = useMutation({
    mutationFn: (run: (c: CoreClient) => Promise<unknown>) => run(core),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.status });
      void qc.invalidateQueries({ queryKey: qk.jobs });
    },
  });
  const lastImport =
    status.lastImportAt === null
      ? ru["status.lastImport.never"]!
      : new Date(status.lastImportAt).toLocaleString("ru-RU");
  return (
    <div className="space-y-6">
      <div className="space-y-4 rounded-md border bg-card p-4">
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-lg font-semibold">
            {status.paused ? (
              <CirclePause aria-hidden="true" className="size-5" />
            ) : (
              <CirclePlay aria-hidden="true" className="size-5" />
            )}
            {status.paused ? ru["status.queue.paused"] : ru["status.queue.running"]}
          </p>
          <p className="text-sm text-muted-foreground">{ru["status.lastImport"]!.replace("{value}", lastImport)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={act.isPending}
            onClick={() => act.mutate((c) => (status.paused ? c.resumeQueue() : c.pauseQueue()))}
          >
            {status.paused ? ru["status.resume"] : ru["status.pause"]}
          </Button>
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate((c) => c.cancelQueued())}>
            {ru["status.cancelQueued"]}
          </Button>
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate((c) => c.cancelRunning())}>
            {ru["status.cancelRunning"]}
          </Button>
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate((c) => c.retryFailed())}>
            {ru["status.retryFailed"]}
          </Button>
          <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate((c) => c.runSync())}>
            {ru["status.runSync"]}
          </Button>
        </div>
      </div>
      {act.isError && <p role="alert">{errorText(act.error)}</p>}
      <Background />
      <Stages status={status} jobs={jobs} />
      <LastErrors errors={status.lastErrors} />
    </div>
  );
}

// The core sends the newest first (capped at five), so the three newest are the main rows.
function LastErrors({ errors }: { errors: CoreStatus["lastErrors"] }) {
  const title = ru["status.errors.title"]!;
  if (errors.length === 0) {
    return <DetailsCard {...detailsText} title={title} rows={[{ label: ru["status.errors.none"]!, value: "" }]} />;
  }
  return (
    <DetailsCard
      {...detailsText}
      title={title}
      rows={errors.slice(0, 3).map(errorRow)}
      extraRows={errors.slice(3).map(errorRow)}
    />
  );
}

function errorRow(e: CoreStatus["lastErrors"][number]): DetailsRow {
  return {
    // The core message is shown only for a code the UI has no text for.
    label: ru[`error.${e.code}`] ?? e.message,
    value: `${new Date(e.at).toLocaleString("ru-RU")} · ${e.code}`,
  };
}
