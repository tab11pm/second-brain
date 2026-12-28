import { useEffect, useRef, useState } from "react";
import type { ReplacementDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { count, formatDay } from "./format";
import { ErrorNote } from "./parts";
import { strings } from "./strings";
import type { Phase } from "./useCoreData";

const copy = strings.replacement;

// One question at a time; the rest of the suggested replacements are only counted.
export function Replacement({
  phase,
  items,
  projectName,
  now,
  onConfirm,
  onOpen,
  onRetry,
}: {
  phase: Phase;
  items: ReplacementDto[];
  projectName: (projectId: string) => string | undefined;
  now: Date;
  onConfirm: (atomId: string) => Promise<void>;
  onOpen: (cardId: string) => void;
  onRetry: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const current = items[0];
  // The button may be gone with the question: after a confirm the focus goes to the status line.
  useEffect(() => {
    if (done) statusRef.current?.focus();
  }, [done]);

  const confirm = async () => {
    if (current === undefined || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onConfirm(current.atomId);
      setDone(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (current === undefined && !done) {
    return phase === "error" ? (
      <ErrorNote message={copy.error} retry={copy.retry} onRetry={onRetry} />
    ) : null;
  }
  const project = current === undefined ? undefined : projectName(current.projectId);
  const more = items.length - 1;
  return (
    <>
      {done && (
        <p ref={statusRef} tabIndex={-1} role="status" className="mt-5 flex items-center gap-2 text-mark outline-none">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
            <circle cx="12" cy="12" r="8.5" />
            <path d="m8.5 12.3 2.4 2.4 4.6-5" />
          </svg>
          {copy.confirmed}
        </p>
      )}
      {current !== undefined && (
        <div role="group" aria-labelledby="overview-replacement" className="mt-5 rounded-[14px] bg-secondary px-4 py-4">
          <h2 id="overview-replacement" className="text-[15.5px] font-bold">
            {copy.heading}
          </h2>
          <p className="mt-1 text-muted-foreground">
            {project !== undefined && <span className="font-semibold text-foreground">{project}. </span>}
            {copy.hint}
          </p>
          <dl className="mt-3 grid grid-cols-[52px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{copy.before}</dt>
            <dd className="text-muted-foreground">
              {current.before.text}
              {current.before.eventAt !== null && <DateNote iso={current.before.eventAt} now={now} />}
            </dd>
            <dt className="text-mark">{copy.after}</dt>
            <dd className="font-semibold">
              {current.after.text}
              {current.after.eventAt !== null && <DateNote iso={current.after.eventAt} now={now} muted />}
            </dd>
          </dl>
          <div className="mt-3.5 flex flex-wrap gap-2">
            <Button onClick={() => void confirm()} disabled={busy}>
              {copy.confirm}
            </Button>
            <Button variant="outline" onClick={() => onOpen(current.cardId)}>
              {copy.openCard}
            </Button>
          </div>
          {failed && (
            <p role="alert" className="mt-2 text-sm text-destructive">
              {copy.confirmFailed}
            </p>
          )}
          {more > 0 && <p className="mt-2 text-sm text-muted-foreground">{copy.more(count(more, copy.moreWord))}</p>}
        </div>
      )}
    </>
  );
}

function DateNote({ iso, now, muted = false }: { iso: string; now: Date; muted?: boolean }) {
  return <span className={muted ? "ml-1.5 whitespace-nowrap font-normal text-muted-foreground" : "ml-1.5 whitespace-nowrap"}>({formatDay(iso, now)})</span>;
}
