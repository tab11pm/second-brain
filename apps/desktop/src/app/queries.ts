import { QueryClient } from "@tanstack/react-query";
import type { SearchQuery } from "@second-brain/plugin-sdk";

// The core is local: a failed call is shown at once, not retried in the background.
export function createQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

export const qk = {
  status: ["status"] as const,
  sources: ["sources"] as const,
  projects: ["projects"] as const,
  jobs: ["jobs"] as const,
  plugins: ["plugins"] as const,
  candidates: ["candidates"] as const,
  provider: ["provider"] as const,
  discovery: ["discovery"] as const,
  estimate: ["estimate"] as const,
  usage: ["usage"] as const,
  tombstones: ["tombstones"] as const,
  search: (q: SearchQuery) => ["search", q] as const,
  record: (id: string) => ["record", id] as const,
  excerpt: (id: string) => ["excerpt", id] as const,
};
