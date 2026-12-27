import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleAlert, Flag, Info, Wrench, type LucideIcon } from "lucide-react";
import type { AtomDto } from "@second-brain/plugin-sdk";
import { Button, cn } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { localDate } from "./format";

const ATOM_ICON: Record<AtomDto["type"], LucideIcon> = {
  fact: Info,
  decision: Flag,
  problem: CircleAlert,
  solution: Wrench,
  constraint: Ban,
};

// The evidence pill of the open source excerpt is pressed; the mark colour is not the only cue.
export function Atoms({
  recordId,
  atoms,
  activeId,
  quoteNumbers,
  onEvidence,
}: {
  recordId: string;
  atoms: AtomDto[];
  activeId: string | null;
  // Numbers of the card's distinct quotes; absent when the card quotes one message.
  quoteNumbers: Map<string, number> | undefined;
  onEvidence: (messageId: string) => void;
}) {
  return (
    <ul className="divide-y divide-border">
      {atoms.map((atom) => (
        <AtomItem
          key={atom.id}
          recordId={recordId}
          atom={atom}
          activeId={activeId}
          quoteNumbers={quoteNumbers}
          onEvidence={onEvidence}
        />
      ))}
    </ul>
  );
}

function AtomItem({
  recordId,
  atom,
  activeId,
  quoteNumbers,
  onEvidence,
}: {
  recordId: string;
  atom: AtomDto;
  activeId: string | null;
  quoteNumbers: Map<string, number> | undefined;
  onEvidence: (messageId: string) => void;
}) {
  const core = useCore();
  const qc = useQueryClient();
  const confirm = useMutation({
    meta: { sound: 'done' },
    mutationFn: () => core.confirmSupersedes(atom.id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.record(recordId) });
      void qc.invalidateQueries({ queryKey: ["search"] });
    },
  });
  const Icon = ATOM_ICON[atom.type];
  return (
    <li className="space-y-2 py-3">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon aria-hidden="true" className="size-3.5" />
        {ru[`search.atom.${atom.type}`]}
      </p>
      <p className="text-[15px] leading-[1.55]">{atom.text}</p>
      {atom.supersedesAtomId && atom.confirmationStatus === "suggested" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-background/50 p-3">
          <p className="text-sm">{ru["search.supersedes.suggested"]}</p>
          <Button size="sm" variant="outline" disabled={confirm.isPending} loading={confirm.isPending} onClick={() => confirm.mutate()}>
            {ru["search.supersedes.confirm"]}
          </Button>
          {confirm.isError && <p role="alert" className="text-sm">{errorText(confirm.error)}</p>}
        </div>
      )}
      {atom.supersedesAtomId && atom.confirmationStatus === "confirmed" && (
        <p className="rounded-xl bg-background/50 p-3 text-sm">{ru["search.supersedes.confirmed"]}</p>
      )}
      {atom.evidence.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {atom.evidence.map((ev) => {
            const active = ev.messageId === activeId;
            const n = quoteNumbers?.get(ev.messageId);
            const date = localDate(ev.eventAt);
            return (
              <Button
                key={ev.messageId}
                size="sm"
                variant="outline"
                aria-pressed={active}
                className={cn("rounded-full", active && "border-mark bg-mark text-background hover:bg-mark")}
                onClick={() => onEvidence(ev.messageId)}
              >
                {n === undefined
                  ? ru["search.evidence"]!.replace("{date}", date)
                  : ru["search.evidence.numbered"]!.replace("{n}", String(n)).replace("{date}", date)}
              </Button>
            );
          })}
        </div>
      )}
    </li>
  );
}
