import { createContext, useContext, type ReactNode } from "react";
import { createSoundScheduler, type SoundScheduler } from "./scheduler";
import { silentPlayer } from "./player";

// Without a provider (tests, the plain renderer) the screens are silent.
const SoundsContext = createContext<SoundScheduler>(createSoundScheduler(silentPlayer));

export function SoundsProvider({ player, children }: { player: SoundScheduler; children: ReactNode }) {
  return <SoundsContext.Provider value={player}>{children}</SoundsContext.Provider>;
}

export function useSounds(): SoundScheduler {
  return useContext(SoundsContext);
}
