import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { localDate } from "./format";

// Quotes of one record in atom order; the step buttons move between them.
export interface QuoteNav {
  index: number;
  last: number;
  onStep: (delta: -1 | 1) => void;
}

// The source pane. Neighbouring messages of the quoted one; the target is marked by a box, text and aria-current.
export function Excerpt({
  ready,
  messageId,
  targetNumber,
  nav,
}: {
  ready: boolean;
  messageId: string | null;
  // The number of the quote in the card; absent when the card quotes one message.
  targetNumber: number | undefined;
  nav?: QuoteNav;
}) {
  return (
    <section
      aria-labelledby="excerpt-heading"
      className="panel flex min-h-0 w-[316px] shrink-0 flex-col overflow-auto rounded-[18px] max-[1179px]:w-[290px]"
    >
      <header className="sticky top-0 z-10 flex items-center gap-2 bg-card px-4 py-3">
        <h3 id="excerpt-heading" className="min-w-0 flex-1 text-sm font-semibold">
          {ru["search.excerpt.title"]}
        </h3>
        {nav && (
          <div className="flex shrink-0 gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={ru["search.quote.prev"]!}
              disabled={nav.index <= 0}
              onClick={() => nav.onStep(-1)}
            >
              <ChevronUp aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={ru["search.quote.next"]!}
              disabled={nav.index >= nav.last}
              onClick={() => nav.onStep(1)}
            >
              <ChevronDown aria-hidden="true" />
            </Button>
          </div>
        )}
      </header>
      <div className="space-y-2 px-3 pb-3">
        {!ready ? null : messageId === null ? (
          <p className="p-1 text-muted-foreground">{ru["search.noEvidence"]}</p>
        ) : (
          <Messages messageId={messageId} targetNumber={targetNumber} />
        )}
      </div>
    </section>
  );
}

function Messages({ messageId, targetNumber }: { messageId: string; targetNumber: number | undefined }) {
  const core = useCore();
  const excerpt = useQuery({ queryKey: qk.excerpt(messageId), queryFn: () => core.getSourceExcerpt(messageId) });
  const targetRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!excerpt.data) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    // jsdom has no scrollIntoView; the optional calls keep tests and old engines quiet.
    targetRef.current?.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
  }, [excerpt.data]);
  return (
    <ScreenState query={excerpt}>
      {excerpt.data && (
        <ol className="space-y-1">
          {excerpt.data.messages.map((m) => (
            <li
              key={m.id}
              ref={m.isTarget ? targetRef : undefined}
              aria-current={m.isTarget ? "true" : undefined}
              className={m.isTarget ? "space-y-1 rounded-xl bg-mark/10 p-3" : "space-y-1 p-3"}
            >
              {m.isTarget && (
                <p className="text-xs font-medium text-mark">
                  {targetNumber === undefined
                    ? ru["search.excerpt.target"]
                    : ru["search.excerpt.targetNumbered"]!.replace("{n}", String(targetNumber))}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                {ru[`search.role.${m.role}`]} · {localDate(m.eventAt)}
              </p>
              <p className="whitespace-pre-wrap text-sm">{m.text}</p>
            </li>
          ))}
        </ol>
      )}
    </ScreenState>
  );
}
