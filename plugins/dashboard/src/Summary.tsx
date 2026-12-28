import { distinguishingLabels, type UiPageProps } from "@second-brain/plugin-sdk";
import { count, formatDay, formatWhen, plural } from "./format";
import { ErrorNote } from "./parts";
import type { Summary as SummaryData } from "./loaders";
import { strings } from "./strings";
import type { Phase } from "./useCoreData";

type Open = UiPageProps["open"];
const copy = strings.summary;

export function Summary({
  phase,
  data,
  now,
  open,
  onRetry,
}: {
  phase: Phase;
  data: SummaryData | null;
  now: Date;
  open: Open;
  onRetry: () => void;
}) {
  if (data === null) {
    return phase === "error" ? <ErrorNote message={copy.error} retry={copy.retry} onRetry={onRetry} /> : null;
  }
  const { status, sources, activeCardJobs } = data;
  const selected = data.projects.filter((p) => p.selected);
  // Labels are computed over the rows shown here, so a name repeats only when it repeats on this list.
  const labels = distinguishingLabels(selected);
  const projects = selected
    .map((p) => ({ ...p, last: lastActivity(p.sessions.map((s) => s.lastActivityAt)) }))
    .sort((a, b) => (b.last ?? "").localeCompare(a.last ?? ""));
  const base = [
    [status.counts.projects, copy.baseWords.projects],
    [status.counts.sessions, copy.baseWords.sessions],
    [status.counts.messages, copy.baseWords.messages],
    [status.counts.cards, copy.baseWords.cards],
  ] as const;
  const queue = !status.providerConfigured
    ? copy.queueNoModel
    : activeCardJobs > 0
      ? copy.queueBusy(count(activeCardJobs, copy.queueBusyWords))
      : copy.queueDone;

  return (
    <>
      <h2 className="text-[15.5px] font-bold">{copy.projects}</h2>
      {projects.length === 0 && <p className="mt-2 text-muted-foreground">{copy.noProjects}</p>}
      <ul className="mt-2 space-y-0.5">
        {projects.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => open({ screen: "projects" })}
              className="-mx-2.5 flex w-[calc(100%+1.25rem)] items-start justify-between gap-2.5 rounded-[10px] px-2.5 py-2 text-left hover:bg-accent"
            >
              <span className="min-w-0">
                <span className="block font-semibold break-words">{p.displayName}</span>
                {labels.has(p.id) && (
                  <span className="block truncate text-xs text-muted-foreground" title={p.canonicalPath ?? undefined}>
                    {labels.get(p.id)}
                  </span>
                )}
                <span className="block text-xs text-muted-foreground">{count(p.sessions.length, copy.sessions)}</span>
              </span>
              <span className="shrink-0 pt-0.5 text-xs whitespace-nowrap text-muted-foreground">
                {p.last !== null ? formatDay(p.last, now) : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>

      <h2 className="mt-6 text-[15.5px] font-bold">{copy.base}</h2>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-2.5 gap-y-3">
        {base.map(([n, forms]) => (
          <div key={forms[0]} className="flex flex-col-reverse">
            <dt className="text-xs text-muted-foreground">{plural(n, forms)}</dt>
            <dd className="text-[19px] font-bold tabular-nums">{n.toLocaleString("ru-RU")}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-6 text-[15.5px] font-bold">{copy.sources}</h2>
      {sources.length === 0 && <p className="mt-2 text-muted-foreground">{copy.noSources}</p>}
      <ul className="mt-2.5 flex flex-col gap-2.5">
        {sources.map((s) => (
          <li key={s.id}>
            <span className="block font-semibold">{s.name}</span>
            <span className="block text-xs text-muted-foreground">
              {s.lastSuccessAt !== null
                ? copy.updatedAt(formatWhen(s.lastSuccessAt, now, copy.today, copy.at))
                : copy.neverUpdated}
            </span>
          </li>
        ))}
      </ul>

      <p className="mt-4 text-xs text-muted-foreground">
        {copy.queue}{" "}
        <button
          type="button"
          className="text-link underline underline-offset-4"
          onClick={() => open({ screen: "status" })}
        >
          {queue}
        </button>
      </p>
    </>
  );
}

// The newest session time of a project, ISO strings compare as dates.
function lastActivity(times: (string | null)[]): string | null {
  let last: string | null = null;
  for (const t of times) if (t !== null && (last === null || t > last)) last = t;
  return last;
}
