import { useId, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ru } from "../../i18n/ru";

// Unselected projects in system temporary folders, collapsed by default. Rows are not mounted while closed.
// `active` is the id of the active project when it sits in this group, else null. A group opens by itself
// when the active project changes to one of its rows, and when `alone` (no other project is listed).
// Until the user clicks, that is the open state; a click always wins.
export function TemporaryGroup({
  count,
  active,
  alone,
  listClassName,
  children,
}: {
  count: number;
  active: string | null;
  alone: boolean;
  listClassName?: string;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<boolean | undefined>(undefined);
  const [seen, setSeen] = useState(active);
  // Reset during render, not in an effect: a new active project reopens the group at once.
  if (active !== seen) {
    setSeen(active);
    setPicked(undefined);
  }
  const id = useId();
  const open = picked ?? (active !== null || alone);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setPicked(!open)}
        className="flex w-full items-center gap-2 rounded-[12px] px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {open ? (
          <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        ) : (
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
        )}
        {ru["projects.temporary"]!.replace("{n}", String(count))}
      </button>
      {open && (
        <ul id={id} className={listClassName}>
          {children}
        </ul>
      )}
    </div>
  );
}
