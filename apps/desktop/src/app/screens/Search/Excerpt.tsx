import { useQuery } from "@tanstack/react-query";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { localDate } from "./format";

// Neighbouring messages of a source message; the target is marked by text and aria-current, not colour alone.
export function Excerpt({ messageId }: { messageId: string }) {
  const core = useCore();
  const excerpt = useQuery({ queryKey: qk.excerpt(messageId), queryFn: () => core.getSourceExcerpt(messageId) });
  return (
    <section aria-labelledby="excerpt-heading" className="space-y-2">
      <h4 id="excerpt-heading" className="font-semibold">
        {ru["search.excerpt.title"]}
      </h4>
      <ScreenState query={excerpt}>
        {excerpt.data && (
          <ol className="space-y-2">
            {excerpt.data.messages.map((m) => (
              <li
                key={m.id}
                aria-current={m.isTarget ? "true" : undefined}
                className={m.isTarget ? "space-y-1 rounded-md border-2 border-primary p-3" : "space-y-1 p-3"}
              >
                {m.isTarget && <p className="text-sm font-medium">{ru["search.excerpt.target"]}</p>}
                <p className="text-sm text-muted-foreground">
                  {ru[`search.role.${m.role}`]} · {localDate(m.eventAt)}
                </p>
                <p className="whitespace-pre-wrap">{m.text}</p>
              </li>
            ))}
          </ol>
        )}
      </ScreenState>
    </section>
  );
}
