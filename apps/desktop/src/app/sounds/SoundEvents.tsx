import { useEffect } from "react";
import { useSounds } from "./context";
import { installSoundEvents } from "./events";

// Mounted once in App: the listeners go away with it.
export function SoundEvents() {
  const sounds = useSounds();
  useEffect(() => installSoundEvents(sounds), [sounds]);
  return null;
}
