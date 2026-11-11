import type { QueryClient } from "@tanstack/react-query";
import { qk } from "../../queries";

// A plugin change moves the plugin list, the install candidates, the nav (built from the list), sources and status.
export function refreshPlugins(qc: QueryClient): void {
  for (const queryKey of [qk.plugins, qk.candidates, qk.sources, qk.status]) void qc.invalidateQueries({ queryKey });
}
