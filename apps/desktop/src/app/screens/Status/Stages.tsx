import { useNavigate } from "react-router";
import { DetailsCard, type DetailsRow } from "@second-brain/ui";
import type { CoreStatus, JobDto, JobState } from "@second-brain/plugin-sdk";
import { detailsText } from "../../details-text";
import { ru } from "../../i18n/ru";
import { countByState, type StateCounts } from "./stages";

const BLOCK_REASONS = ["provider_not_configured", "budget_exhausted"] as const;

// J-01 step 7: collection, indexing and AI processing are three separate stages.
export function Stages({ status, jobs }: { status: CoreStatus; jobs: JobDto[] }) {
  const navigate = useNavigate();
  const collect = countByState(jobs, "import");
  const ai = countByState(jobs, "card");
  const blocked = jobs.filter((j) => j.type === "card" && j.state === "queued" && j.blockedReason !== null);
  const blockedRows: DetailsRow[] = [];
  if (blocked.length > 0) {
    blockedRows.push({ label: ru["status.blocked.label"]!, value: String(blocked.length) });
    for (const reason of BLOCK_REASONS) {
      if (!blocked.some((j) => j.blockedReason === reason)) continue;
      blockedRows.push({ label: ru[`status.blocked.${reason}`]!, value: ru["status.blocked.link"]!, href: "/model" });
    }
  }
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <DetailsCard
        {...detailsText}
        title={ru["status.stage.collect"]!}
        rows={stateRows(collect, ["queued", "running", "failed"])}
        extraRows={stateRows(collect, ["succeeded", "retry_wait", "cancelled"])}
      />
      <DetailsCard
        {...detailsText}
        title={ru["status.stage.index"]!}
        rows={[
          { label: ru["status.index.messages"]!, value: String(status.counts.messages) },
          { label: ru["status.index.cards"]!, value: String(status.counts.cards) },
          { label: ru["status.index.label"]!, value: ru["status.index.memory"]!, pill: true },
        ]}
      />
      <DetailsCard
        {...detailsText}
        title={ru["status.stage.ai"]!}
        rows={[...stateRows(ai, ["queued", "running", "failed"]), ...blockedRows]}
        extraRows={stateRows(ai, ["succeeded", "retry_wait", "cancelled"])}
        onLink={(href) => navigate(href)}
      />
    </div>
  );
}

// Each state is a text label with its number, so the counts do not rely on colour.
function stateRows(counts: StateCounts, states: JobState[]): DetailsRow[] {
  return states.map((s) => ({
    label: ru[`status.state.${s}`]!,
    value: String(counts[s]),
    pill: s === "failed" && counts[s] > 0,
  }));
}
