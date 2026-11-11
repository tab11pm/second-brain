import { useEffect, useState } from "react";
import type { CoreStatus, UiPageProps } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { strings } from "./strings";

type Load = { kind: "loading" } | { kind: "error" } | { kind: "ready"; status: CoreStatus };

export function StatsPage({ core }: UiPageProps) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [crashed, setCrashed] = useState(false);

  useEffect(() => {
    let active = true;
    core.getStatus().then(
      (status) => {
        if (active) setLoad({ kind: "ready", status });
      },
      () => {
        if (active) setLoad({ kind: "error" });
      },
    );
    return () => {
      active = false;
    };
  }, [core]);

  // Throws on render so the host's error boundary (UIX-03) shows the fallback, not the page.
  if (crashed) throw new Error(strings.crashError);
  if (load.kind === "loading") return <p role="status">{strings.loading}</p>;
  if (load.kind === "error") return <p role="alert">{strings.error}</p>;

  const { counts, jobCounts } = load.status;
  const jobs = Object.values(jobCounts).reduce((sum, n) => sum + n, 0);
  return (
    <section className="flex flex-col gap-4 rounded-md border bg-card p-4">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2">
        <dt>{strings.projects}</dt>
        <dd>{counts.projects}</dd>
        <dt>{strings.cards}</dt>
        <dd>{counts.cards}</dd>
        <dt>{strings.jobs}</dt>
        <dd>{jobs}</dd>
      </dl>
      <div>
        <Button type="button" variant="destructive" onClick={() => setCrashed(true)}>
          {strings.crashButton}
        </Button>
      </div>
    </section>
  );
}
