import type { QueryClient } from "@tanstack/react-query";
import { qk } from "../../queries";

// A change to projects or sources moves the lists, the status and the exclusions. A deleted or merged
// session also changes which hits the search returns, so search results are dropped as well.
export function refreshProjectData(qc: QueryClient, { search = false } = {}): void {
  for (const queryKey of [qk.projects, qk.sources, qk.status, qk.tombstones]) void qc.invalidateQueries({ queryKey });
  if (search) void qc.invalidateQueries({ queryKey: ["search"] });
}
