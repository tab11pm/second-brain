import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AtomDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";
import { useCore } from "../../core-context";
import { ru } from "../../i18n/ru";
import { qk } from "../../queries";
import { errorText } from "../../state/error-text";
import { localDate } from "./format";

export function Atoms({
  recordId,
  atoms,
  onEvidence,
}: {
  recordId: string;
  atoms: AtomDto[];
  onEvidence: (messageId: string) => void;
}) {
  return (
    <section aria-labelledby="atoms-heading" className="space-y-3">
      <h4 id="atoms-heading" className="font-semibold">
        {ru["search.atoms"]}
      </h4>
      <ul className="space-y-4">
        {atoms.map((atom) => (
          <AtomItem key={atom.id} recordId={recordId} atom={atom} onEvidence={onEvidence} />
        ))}
      </ul>
    </section>
  );
}

function AtomItem({
  recordId,
  atom,
  onEvidence,
}: {
  recordId: string;
  atom: AtomDto;
  onEvidence: (messageId: string) => void;
}) {
  const core = useCore();
  const qc = useQueryClient();
  const confirm = useMutation({
    mutationFn: () => core.confirmSupersedes(atom.id),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: qk.record(recordId) });
      void qc.invalidateQueries({ queryKey: ["search"] });
    },
  });
  return (
    <li className="space-y-2">
      <p>
        <span className="font-medium">{ru[`search.atom.${atom.type}`]}:</span> {atom.text}
      </p>
      {atom.supersedesAtomId && atom.confirmationStatus === "suggested" && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm">{ru["search.supersedes.suggested"]}</p>
          <Button size="sm" variant="outline" disabled={confirm.isPending} onClick={() => confirm.mutate()}>
            {ru["search.supersedes.confirm"]}
          </Button>
          {confirm.isError && <p role="alert" className="text-sm">{errorText(confirm.error)}</p>}
        </div>
      )}
      {atom.supersedesAtomId && atom.confirmationStatus === "confirmed" && (
        <p className="text-sm">{ru["search.supersedes.confirmed"]}</p>
      )}
      {atom.evidence.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {atom.evidence.map((ev) => (
            <Button key={ev.messageId} size="sm" variant="ghost" onClick={() => onEvidence(ev.messageId)}>
              {ru["search.evidence"]!.replace("{date}", localDate(ev.eventAt))}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}
