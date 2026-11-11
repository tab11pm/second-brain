import { useEffect, useState } from "react";
import type { CoreClient, CoreStatus, JobDto, JobState, SourceDto, UiPageProps } from "@second-brain/plugin-sdk";
import { Card, CardContent, CardHeader, CardTitle } from "@second-brain/ui";
import { strings } from "./strings";

const RECENT_JOBS = 5;

interface Snapshot {
  status: CoreStatus;
  jobs: JobDto[];
  sources: SourceDto[];
}

async function loadSnapshot(core: CoreClient): Promise<Snapshot> {
  const [status, jobs, sources] = await Promise.all([core.getStatus(), core.listJobs(), core.listSources()]);
  // ISO UTC strings in updatedAt sort correctly as text.
  const recent = [...jobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_JOBS);
  return { status, jobs: recent, sources };
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("ru-RU");
}

export function DashboardPage({ core }: UiPageProps) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "error" } | { kind: "ready"; data: Snapshot }>({
    kind: "loading",
  });

  useEffect(() => {
    let active = true;
    loadSnapshot(core).then(
      (data) => {
        if (active) setState({ kind: "ready", data });
      },
      () => {
        if (active) setState({ kind: "error" });
      },
    );
    return () => {
      active = false;
    };
  }, [core]);

  if (state.kind === "loading") return <p role="status">{strings.loading}</p>;
  if (state.kind === "error") return <p role="alert">{strings.error}</p>;

  const { status, jobs, sources } = state.data;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>{strings.volume}</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
            <dt>{strings.projects}</dt>
            <dd>{status.counts.projects}</dd>
            <dt>{strings.sessions}</dt>
            <dd>{status.counts.sessions}</dd>
            <dt>{strings.messages}</dt>
            <dd>{status.counts.messages}</dd>
            <dt>{strings.cards}</dt>
            <dd>{status.counts.cards}</dd>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{strings.queue}</CardTitle>
        </CardHeader>
        <CardContent>
          <p>{status.paused ? strings.paused : strings.running}</p>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
            {(Object.keys(strings.jobStates) as JobState[]).map((state) => (
              <div key={state} className="contents">
                <dt>{strings.jobStates[state]}</dt>
                <dd>{status.jobCounts[state]}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{strings.sources}</CardTitle>
        </CardHeader>
        <CardContent>
          {sources.length === 0 ? <p>{strings.noSources}</p> : null}
          <ul className="flex flex-col gap-2">
            {sources.map((source) => (
              <li key={source.id}>
                <p>{source.name}</p>
                <p>{source.diagnostic.message}</p>
                <p>{strings.sessionCount(source.sessionCount)}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{strings.recent}</CardTitle>
        </CardHeader>
        <CardContent>
          {jobs.length === 0 ? <p>{strings.noActivity}</p> : null}
          <ul className="flex flex-col gap-2">
            {jobs.map((job) => (
              <li key={job.id}>
                <p>
                  {strings.jobType[job.type]}: {strings.jobStates[job.state]}
                </p>
                <p>{formatTime(job.updatedAt)}</p>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
