import { Loader2 } from "lucide-react";
import { cn } from "../lib/utils";

// Decorative only: pair it with visible text or an accessible name on the parent.
function Spinner({ className }: { className?: string }) {
  return (
    <Loader2
      aria-hidden="true"
      className={cn("animate-spin motion-reduce:animate-none", className)}
    />
  );
}

export { Spinner };
