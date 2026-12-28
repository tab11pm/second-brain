import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router";
import type { CoreStatus, JobDto } from "@second-brain/plugin-sdk";
import { cn, drawnLevel } from "@second-brain/ui";
import { useCore } from "../core-context";
import { ru } from "../i18n/ru";
import { qk } from "../queries";
import { progressingJobs, stageTotal, type StageWork, useStageWork } from "../queue-progress";

// The queue at a glance, above Settings in the menu: one bar per stage, one label and one state line.
// Collect and index both read the imports, as on the Status screen; AI reads the cards.
const STAGES: { key: "collect" | "index" | "ai"; label: string; type: JobDto["type"]; fill: string }[] = [
  { key: "collect", label: "collect", type: "import", fill: "bg-stage-1" },
  { key: "index", label: "index", type: "import", fill: "bg-stage-2" },
  { key: "ai", label: "ai", type: "card", fill: "bg-stage-3" },
];

export function WorkSummary() {
  const core = useCore();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: 2000 });
  const s = status.data;
  const state = s === undefined ? null : summaryState(s);
  const failed = s !== undefined && !s.paused && s.jobCounts.failed > 0;
  const work = useStageWork(s);
  const bars = s === undefined ? [] : barsOf(s, work);

  return (
    <NavLink
      to="/status"
      title={ru["nav.status"]!}
      className={({ isActive }) =>
        cn("flex flex-col gap-[7px] rounded-xl p-3 text-sm hover:bg-accent", isActive && "bg-selected")
      }
    >
      <span aria-hidden="true" className="flex w-full gap-1">
        {bars.map((bar) => (
          <span key={bar.label} className="relative block h-1.5 min-w-0 flex-1 overflow-hidden rounded-[6px] bg-track">
            <span
              data-level={bar.level}
              className={cn(
                "absolute inset-y-0 left-0 overflow-hidden rounded-[6px] transition-[width] motion-reduce:transition-none",
                bar.fill,
              )}
              style={{ width: `${bar.level * 100}%` }}
            >
              {bar.running && <span className="stage-sheen absolute inset-0" />}
            </span>
          </span>
        ))}
      </span>
      <span className="font-normal max-[1179px]:sr-only">{ru["nav.status"]!}</span>
      <span role="status" className={cn("text-xs text-muted-foreground max-[1179px]:sr-only", failed && "text-destructive")}>
        {state}
      </span>
    </NavLink>
  );
}

// An empty queue is finished: every bar full. A stage with no jobs in a busy queue stays empty. A started stage
// is drawn at least a little (drawnLevel), so 4 of 25 527 does not look empty.
function barsOf(s: CoreStatus, work: StageWork) {
  const queueEmpty = stageTotal(s.jobCounts) === 0;
  return STAGES.map((stage) => {
    const counts = s.jobCountsByType[stage.type];
    const total = stageTotal(counts);
    const level = queueEmpty ? 1 : total === 0 ? 0 : drawnLevel(counts.succeeded / total);
    // The same stage work as the Status stepper: paused, finished and waiting stages stand still.
    const moving = stage.key === "collect" ? work.collect : stage.key === "index" ? work.index : work.ai;
    return { label: stage.label, fill: stage.fill, level, running: moving };
  });
}

function summaryState(s: CoreStatus): string {
  if (s.paused) return ru["work.paused"]!;
  if (s.jobCounts.failed > 0) return ru["work.failed"]!.replace("{value}", String(s.jobCounts.failed));
  const remaining = progressingJobs(s);
  if (remaining > 0) return ru["work.remaining"]!.replace("{value}", String(remaining));
  if (s.blockedCount > 0) return s.providerConfigured ? ru["work.tokenLimit"]! : ru["work.noModel"]!;
  return ru["work.done"]!;
}
