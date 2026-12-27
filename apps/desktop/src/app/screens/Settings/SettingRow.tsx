import type { ReactNode } from "react";
import { Label } from "@second-brain/ui";

// One setting: label and hint on the left, the control on the right (about 270 px).
// The row stacks under 700 px of pane width: Settings puts the @container on the reading pane.
export function SettingRow({
  label,
  hint,
  htmlFor,
  labelId,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  htmlFor?: string;
  labelId?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-border py-5 @[700px]:flex-row @[700px]:items-start @[700px]:gap-8">
      <div className="min-w-0 flex-1 space-y-1">
        {htmlFor ? (
          <Label id={labelId} htmlFor={htmlFor} className="block text-sm leading-snug font-semibold">
            {label}
          </Label>
        ) : (
          <div id={labelId} className="text-sm leading-snug font-semibold">
            {label}
          </div>
        )}
        {hint !== undefined && <div className="text-xs leading-relaxed text-muted-foreground">{hint}</div>}
      </div>
      {children !== undefined && <div className="min-w-0 space-y-2 @[700px]:w-[270px] @[700px]:shrink-0">{children}</div>}
    </div>
  );
}
