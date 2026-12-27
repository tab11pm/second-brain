import { useQuery } from "@tanstack/react-query";
import { NavLink } from "react-router";
import type { CoreStatus } from "@second-brain/plugin-sdk";
import { cn } from "@second-brain/ui";
import { useCore } from "../core-context";
import { ru } from "../i18n/ru";
import { qk } from "../queries";
import { progressingJobs } from "../queue-progress";

// The queue at a glance, above Settings in the menu: progress bar, label and one state line.
export function WorkSummary() {
  const core = useCore();
  const status = useQuery({ queryKey: qk.status, queryFn: () => core.getStatus(), refetchInterval: 2000 });
  const s = status.data;
  const state = s === undefined ? null : summaryState(s);
  const failed = s !== undefined && !s.paused && s.jobCounts.failed > 0;

  return (
    <NavLink
      to="/status"
      title={ru["nav.status"]!}
      className={({ isActive }) =>
        cn("flex flex-col gap-1.5 rounded-xl px-3 py-2 text-sm hover:bg-accent", isActive && "bg-selected")
      }
    >
      <span aria-hidden="true" className="block h-1 w-full overflow-hidden rounded-full bg-accent">
        <span
          className="block h-full rounded-full bg-linear-to-r from-stage-1 via-stage-2 to-stage-3 transition-[width] motion-reduce:transition-none"
          style={{ width: `${s === undefined ? 0 : progressPercent(s)}%` }}
        />
      </span>
      <span className="font-medium max-[1179px]:sr-only">{ru["nav.status"]!}</span>
      <span role="status" className={cn("text-xs text-muted-foreground max-[1179px]:sr-only", failed && "text-destructive")}>
        {state}
      </span>
    </NavLink>
  );
}

// Succeeded over everything except cancelled; an empty queue counts as done.
function progressPercent(s: CoreStatus): number {
  const { succeeded, queued, running, retry_wait, failed } = s.jobCounts;
  const total = succeeded + queued + running + retry_wait + failed;
  return total === 0 ? 100 : Math.round((succeeded / total) * 100);
}

function summaryState(s: CoreStatus): string {
  if (s.paused) return ru["work.paused"]!;
  if (s.jobCounts.failed > 0) return ru["work.failed"]!.replace("{value}", String(s.jobCounts.failed));
  const remaining = progressingJobs(s);
  if (remaining > 0) return ru["work.remaining"]!.replace("{value}", String(remaining));
  if (s.blockedCount > 0) return s.providerConfigured ? ru["work.tokenLimit"]! : ru["work.noModel"]!;
  return ru["work.done"]!;
}
