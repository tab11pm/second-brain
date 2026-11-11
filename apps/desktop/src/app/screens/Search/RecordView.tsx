import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, type To } from "react-router";
import type { RecordDto } from "@second-brain/plugin-sdk";
import { Badge } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { ScreenState } from "../../state/ScreenState";
import { Atoms } from "./Atoms";
import { Excerpt } from "./Excerpt";
import { localDate } from "./format";

type CardRecord = Extract<RecordDto, { kind: "card" }>;
type MessageRecord = Extract<RecordDto, { kind: "message" }>;

export function RecordView({ id, closeTo }: { id: string; closeTo: To }) {
  const core = useCore();
  const record = useQuery({ queryKey: qk.record(id), queryFn: () => core.getRecord(id) });
  return (
    <section aria-labelledby="record-heading" className="space-y-4 rounded-md border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="record-heading" className="text-lg font-semibold">
          {ru["search.record"]}
        </h2>
        <Link to={closeTo} className="text-sm underline underline-offset-4">
          {ru["search.record.close"]}
        </Link>
      </div>
      <ScreenState query={record}>
        {record.data &&
          (record.data.kind === "card" ? <CardView card={record.data} /> : <MessageView message={record.data} />)}
      </ScreenState>
    </section>
  );
}

function CardView({ card }: { card: CardRecord }) {
  // The excerpt of one evidence message is open at a time.
  const [openMessage, setOpenMessage] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xl font-semibold">{card.title}</h3>
        <Badge variant="secondary">{ru["search.ai"]}</Badge>
        {card.superseded && <Badge variant="outline">{ru["search.superseded"]}</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">{localDate(card.eventAt)}</p>
      <p>
        <span className="font-medium">{ru["search.summary"]}</span> {card.summary}
      </p>
      {card.keywords.length > 0 && (
        <p>
          <span className="font-medium">{ru["search.keywords"]}</span> {card.keywords.join(", ")}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {ru["search.processing"]!.replace("{version}", card.processorVersion)
          .replace("{prompt}", card.promptVersion)
          .replace("{model}", card.modelId)}
      </p>
      <Atoms recordId={card.id} atoms={card.atoms} onEvidence={setOpenMessage} />
      {openMessage !== null && <Excerpt messageId={openMessage} />}
    </div>
  );
}

function MessageView({ message }: { message: MessageRecord }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {ru["search.type.message"]} · {ru[`search.role.${message.role}`]} · {localDate(message.eventAt)}
      </p>
      <p className="whitespace-pre-wrap">{message.text}</p>
      <Excerpt messageId={message.id} />
    </div>
  );
}
