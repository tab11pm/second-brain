import { useQuery } from "@tanstack/react-query";
import type { ImportEstimate, ProjectDto } from "@second-brain/plugin-sdk";
import { useCore } from "../../core-context";
import { formatSize } from "../../format";
import { ru } from "../../i18n/ru";
import type { Draft } from "../../project-draft";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";

const approx = (value: string) => ru["summary.approxValue"]!.replace("{value}", value);

// An unknown tariff is shown as unknown, never as a zero cost (LLM-04, LLM-05).
function costText(e: ImportEstimate): string {
  if (e.approxCost === null) return ru["summary.costUnknown"]!;
  const amount = e.approxCost.amount.toLocaleString("ru-RU", { maximumFractionDigits: 4 });
  return approx(`${amount} ${e.approxCost.currency}`);
}

// The import summary shown before the confirmed start: the estimate is read after the selection is saved.
export function SummaryStep({ projects, draftOf }: { projects: ProjectDto[]; draftOf: (p: ProjectDto) => Draft }) {
  const core = useCore();
  // Refetched on every visit: the estimate must match the selection saved on leaving the first step.
  const estimate = useQuery({ queryKey: qk.estimate, queryFn: () => core.estimateImport() });
  const size = projects.reduce((sum, p) => sum + (p.recommendation?.sizeBytes ?? 0), 0);

  return (
    <section className="space-y-4">
      <h2 className="text-[15px] font-bold">{ru["welcome.summary"]}</h2>
      <p>{ru["summary.intro"]}</p>
      <ScreenState query={estimate}>
        {estimate.data && (
          <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="font-medium">{ru["summary.sessions"]}</dt>
            <dd>{estimate.data.sessions}</dd>
            <dt className="font-medium">{ru["summary.messages"]}</dt>
            <dd>{estimate.data.messages}</dd>
            <dt className="font-medium">{ru["summary.tokens"]}</dt>
            <dd>{approx(estimate.data.approxTokens.toLocaleString("ru-RU"))}</dd>
            <dt className="font-medium">{ru["summary.cost"]}</dt>
            <dd>{costText(estimate.data)}</dd>
            {size > 0 && (
              <>
                <dt className="font-medium">{ru["welcome.size"]}</dt>
                <dd>{formatSize(size)}</dd>
              </>
            )}
          </dl>
        )}
      </ScreenState>

      <div className="space-y-2">
        <p className="font-medium">{ru["summary.projects"]}</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {projects.map((p) => {
            const d = draftOf(p);
            const period = d.mode === "all" ? ru["summary.period.all"] : `${ru["summary.period.from"]} ${d.date}`;
            const excluded = d.exclusions.length > 0 ? ` · ${ru["summary.excluded"]} ${d.exclusions.length}` : "";
            return (
              <li key={p.id}>
                {p.displayName}: {period}
                {excluded}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
