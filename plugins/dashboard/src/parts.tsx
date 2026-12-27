import type { AtomDto } from "@second-brain/plugin-sdk";
import { Button } from "@second-brain/ui";

// Same shapes as the mockup: flag, warning, check, info, limit line. The kind is also in the text label.
export function AtomIcon({ type }: { type: AtomDto["type"] }) {
  const common = {
    "aria-hidden": true,
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "mt-0.5 shrink-0 text-muted-foreground",
  };
  switch (type) {
    case "decision":
      return (
        <svg {...common}>
          <path d="M5 21V4M5 4h12l-2.5 4L17 12H5" />
        </svg>
      );
    case "problem":
      return (
        <svg {...common}>
          <path d="M12 4 2.8 19.5h18.4Z" />
          <path d="M12 10v4.5M12 17v.1" />
        </svg>
      );
    case "solution":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="m8.5 12.3 2.4 2.4 4.6-5" />
        </svg>
      );
    case "fact":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 11v5M12 8v.1" />
        </svg>
      );
    case "constraint":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8 12h8" />
        </svg>
      );
  }
}

// A failed load: the text says what failed, the button asks again.
export function ErrorNote({ message, retry, onRetry }: { message: string; retry: string; onRetry: () => void }) {
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-[13px] border border-destructive/40 px-4 py-3 text-sm">
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        {retry}
      </Button>
    </div>
  );
}
