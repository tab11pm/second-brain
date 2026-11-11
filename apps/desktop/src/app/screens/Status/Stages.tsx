import type { ReactNode } from "react";
import { Link } from "react-router";
import type { CoreStatus, JobDto, JobState } from "@second-brain/plugin-sdk";
import { ru } from "../../i18n/ru";
import { countByState, type StateCounts } from "./stages";

const STATES: JobState[] = ["queued", "running", "succeeded", "retry_wait", "failed", "cancelled"];
const BLOCK_REASONS = ["provider_not_configured", "budget_exhausted"] as const;

// J-01 step 7: collection, indexing and AI processing are three separate stages.
export function Stages({ status, jobs }: { status: CoreStatus; jobs: JobDto[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Stage id="status-collect" title={ru["status.stage.collect"]!}>
        <Counts counts={countByState(jobs, "import")} />
      </Stage>
      <Stage id="status-index" title={ru["status.stage.index"]!}>
        <p>
          {ru["status.index.counts"]!.replace("{messages}", String(status.counts.messages)).replace(
            "{cards}",
            String(status.counts.cards),
          )}
        </p>
        <p className="text-muted-foreground">{ru["status.index.note"]}</p>
      </Stage>
      <Stage id="status-ai" title={ru["status.stage.ai"]!}>
        <Counts counts={countByState(jobs, "card")} />
        <Blocked jobs={jobs} />
      </Stage>
    </div>
  );
}

function Stage({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-md border bg-card p-4">
      <h2 id={id} className="font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

// Each state is a text label with its number, so the counts do not rely on colour.
function Counts({ counts }: { counts: StateCounts }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1">
      {STATES.map((s) => (
        <div key={s} className="flex gap-2">
          <dt className="text-muted-foreground">{ru[`status.state.${s}`]}</dt>
          <dd className="font-medium">{counts[s]}</dd>
        </div>
      ))}
    </dl>
  );
}

function Blocked({ jobs }: { jobs: JobDto[] }) {
  const blocked = jobs.filter((j) => j.type === "card" && j.state === "queued" && j.blockedReason !== null);
  if (blocked.length === 0) return null;
  const reasons = BLOCK_REASONS.filter((r) => blocked.some((j) => j.blockedReason === r));
  return (
    <div className="space-y-1">
      <p>{ru["status.blocked.count"]!.replace("{n}", String(blocked.length))}</p>
      {reasons.map((reason) => (
        <p key={reason}>
          <span>{ru[`status.blocked.${reason}`]}</span>{" "}
          <Link to="/model" className="underline underline-offset-4">
            {ru["status.blocked.link"]}
          </Link>
        </p>
      ))}
    </div>
  );
}
