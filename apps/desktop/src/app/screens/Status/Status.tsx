import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CoreClient, CoreStatus, JobDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { ScreenState } from "../../state/ScreenState";
import { useRouteFocus } from "../../use-route-focus";
import { Stages } from "./Stages";

const POLL_MS = 1000;

export function Status() {
  const ref = useRouteFocus();
  const core = useCore();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: POLL_MS });
  const jobs = useQuery({ queryKey: qk.jobs, queryFn: () => core.listJobs(), refetchInterval: POLL_MS });
  return (
    <section className="space-y-6">
      <h1 ref={ref} tabIndex={-1}>
        {ru["nav.status"]}
      </h1>
      <p>{ru["status.demo"]}</p>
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
      <p>{status.paused ? ru["status.queue.paused"] : ru["status.queue.running"]}</p>
      <p>{ru["status.lastImport"]!.replace("{value}", lastImport)}</p>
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
      {act.isError && <p role="alert">{errorText(act.error)}</p>}
      <Stages status={status} jobs={jobs} />
      <LastErrors errors={status.lastErrors} />
    </div>
  );
}

function LastErrors({ errors }: { errors: CoreStatus["lastErrors"] }) {
  return (
    <section aria-labelledby="status-errors" className="space-y-2">
      <h2 id="status-errors" className="font-semibold">
        {ru["status.errors.title"]}
      </h2>
      {errors.length === 0 ? (
        <p>{ru["status.errors.none"]}</p>
      ) : (
        <ul className="space-y-1">
          {errors.map((e) => (
            <li key={e.jobId}>
              {/* The core message is shown only for a code the UI has no text for. */}
              {ru[`error.${e.code}`] ?? e.message} <code>{e.code}</code>{" "}
              <time dateTime={e.at}>{new Date(e.at).toLocaleString("ru-RU")}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
