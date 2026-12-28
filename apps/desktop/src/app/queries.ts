import { MutationCache, QueryClient, type Mutation } from "@tanstack/react-query";
import type { SearchQuery } from "@second-brain/plugin-sdk";
import { silentPlayer, type SoundPlayer } from "./sounds/player";
import type { VoiceName } from "./sounds/voices";

// meta.sound on a mutation: the voice of its success (a function of the variables picks one per call).
type SoundMeta = VoiceName | ((variables: unknown) => VoiceName | undefined);

// The core is local: a failed call is shown at once, not retried in the background.
export function createQueryClient(sounds: SoundPlayer = silentPlayer): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
    mutationCache: new MutationCache({
      onSuccess: (data, _variables, _context, mutation) => {
        const voice = successVoice(mutation, data);
        if (voice !== null) sounds.play(voice);
      },
      onError: () => sounds.play("error"),
    }),
  });
}

// Success sounds only for a mutation whose meta names a voice. A result with ok:false is a failure (a connection
// check that cannot connect); a file dialog the user closed (canceled:true) did nothing and stays silent.
export function successVoice(mutation: Mutation<unknown, unknown, unknown, unknown>, data: unknown): VoiceName | null {
  const meta = mutation.options.meta?.sound as SoundMeta | undefined;
  const voice = typeof meta === "function" ? meta(mutation.state.variables) : meta;
  if (voice === undefined) return null;
  if (typeof data === "object" && data !== null) {
    if ("canceled" in data && data.canceled === true) return null;
    if ("ok" in data && data.ok === false) return "error";
  }
  return voice;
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
