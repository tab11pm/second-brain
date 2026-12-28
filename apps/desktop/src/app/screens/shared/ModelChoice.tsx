import type { KeyboardEvent } from "react";

export function ModelChoice({
  name,
  value,
  checked,
  onChange,
  onKeyDown,
  title,
  hint,
}: {
  name: string;
  value?: string;
  checked: boolean;
  onChange: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  title: string;
  hint?: string;
}) {
  return (
    <label className="panel flex cursor-pointer gap-3 rounded-[18px] p-4 has-[:checked]:bg-selected">
      <input
        type="radio"
        name={name}
        value={value}
        className="mt-1 accent-primary"
        checked={checked}
        onChange={onChange}
        onKeyDown={onKeyDown}
      />
      <span className="space-y-1">
        <span className="block font-medium">{title}</span>
        {hint && <span className="block text-sm text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}
