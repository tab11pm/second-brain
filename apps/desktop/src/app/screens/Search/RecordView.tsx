import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProjectDto, RecordDto } from "@second-brain/plugin-sdk";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { Atoms } from "./Atoms";
import { Excerpt, type QuoteNav } from "./Excerpt";
import { localDate } from "./format";

type CardRecord = Extract<RecordDto, { kind: "card" }>;
type MessageRecord = Extract<RecordDto, { kind: "message" }>;

// Distinct quoted messages in atom order; a message record quotes itself.
function quotesOf(record: RecordDto): string[] {
  if (record.kind === "message") return [record.id];
  return [...new Set(record.atoms.flatMap((a) => a.evidence.map((e) => e.messageId)))];
}

// Renders the record pane and the source pane side by side; the parent keys it by id.
export function RecordView({ id, projects }: { id: string; projects: ProjectDto[] }) {
  const core = useCore();
  const record = useQuery({ queryKey: qk.record(id), queryFn: () => core.getRecord(id) });
  // The quote the source pane shows; null until the user picks one, then the first quote applies.
  const [picked, setPicked] = useState<string | null>(null);
  const data = record.data;
  const quotes = data ? quotesOf(data) : [];
  const target = picked ?? quotes[0] ?? null;
  const index = target === null ? -1 : quotes.indexOf(target);
  const nav: QuoteNav | undefined =
    quotes.length > 1 ? { index, last: quotes.length - 1, onStep: (d) => setPicked(quotes[index + d] ?? null) } : undefined;
  const projectName = projects.find((p) => p.id === data?.projectId)?.displayName;
  // Quotes are numbered in atom order only when a card quotes more than one message.
  const numbers = quotes.length > 1 ? new Map(quotes.map((id, i): [string, number] => [id, i + 1])) : undefined;

  return (
    <>
      <section
        aria-labelledby="record-heading"
        className="panel-read flex min-h-0 min-w-0 flex-1 flex-col overflow-auto rounded-[18px] px-7 py-6"
      >
        <ScreenState query={record}>
          {data &&
            (data.kind === "card" ? (
              <CardView
                card={data}
                projectName={projectName}
                target={target}
                quoteNumbers={numbers}
                onEvidence={setPicked}
              />
            ) : (
              <MessageView message={data} projectName={projectName} />
            ))}
        </ScreenState>
      </section>
      <Excerpt
        ready={record.isSuccess}
        messageId={target}
        targetNumber={target === null ? undefined : numbers?.get(target)}
        nav={nav}
      />
    </>
  );
}

function CardView({
  card,
  projectName,
  target,
  quoteNumbers,
  onEvidence,
}: {
  card: CardRecord;
  projectName: string | undefined;
  target: string | null;
  quoteNumbers: Map<string, number> | undefined;
  onEvidence: (messageId: string) => void;
}) {
  const meta = [
    ru["search.type.card"],
    card.aiGenerated ? ru["search.ai"] : null,
    card.superseded ? ru["search.superseded"] : null,
    projectName,
    localDate(card.eventAt),
  ];
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">{meta.filter(Boolean).join(" · ")}</p>
      <h2 id="record-heading" className="text-[23px] leading-tight font-bold">
        {card.title}
      </h2>
      <p className="text-[15px] leading-[1.55]">{card.summary}</p>
      <Atoms
        recordId={card.id}
        atoms={card.atoms}
        activeId={target}
        quoteNumbers={quoteNumbers}
        onEvidence={onEvidence}
      />
      <div className="space-y-1 pt-2 text-xs text-muted-foreground">
        {card.keywords.length > 0 && <p>{ru["search.keywords"]} {card.keywords.join(", ")}</p>}
        <p>
          {ru["search.processing"]!.replace("{version}", card.processorVersion)
            .replace("{prompt}", card.promptVersion)
            .replace("{model}", card.modelId)}
        </p>
      </div>
    </div>
  );
}

function MessageView({ message, projectName }: { message: MessageRecord; projectName: string | undefined }) {
  return (
    <div className="space-y-4">
      <p className="text-[13px] text-muted-foreground">
        {[projectName, ru[`search.role.${message.role}`], localDate(message.eventAt)].filter(Boolean).join(" · ")}
      </p>
      <h2 id="record-heading" className="text-[23px] leading-tight font-bold">
        {ru["search.type.message"]}
      </h2>
      <p className="text-[15px] leading-[1.55] whitespace-pre-wrap">{message.text}</p>
    </div>
  );
}
