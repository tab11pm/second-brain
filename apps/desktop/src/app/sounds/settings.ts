// Same style as onboarding.ts: blocked storage falls back to the default (sounds on, normal volume).
const ENABLED_KEY = "sb-sounds";
const VOLUME_KEY = "sb-sounds-volume";
const WAVES_KEY = "sb-sounds-waves";

export type SoundVolume = "quiet" | "normal" | "loud";

// Multiplies every voice's gain; the player caps the result at 1.
export const VOLUME_GAIN: Record<SoundVolume, number> = { quiet: 0.5, normal: 1, loud: 1.6 };

export function soundsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSoundsEnabled(on: boolean): void {
  try {
    localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  } catch {
    // Blocked storage: the setting lasts until the window reloads.
  }
}

export function soundsVolume(): SoundVolume {
  try {
    const v = localStorage.getItem(VOLUME_KEY);
    return v === "quiet" || v === "loud" ? v : "normal";
  } catch {
    return "normal";
  }
}

export function setSoundsVolume(volume: SoundVolume): void {
  try {
    localStorage.setItem(VOLUME_KEY, volume);
  } catch {
    // Blocked storage: see setSoundsEnabled.
  }
}

export function wavesOn(): boolean {
  try {
    return localStorage.getItem(WAVES_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setWavesOn(on: boolean): void {
  try {
    localStorage.setItem(WAVES_KEY, on ? "1" : "0");
  } catch {
    // Blocked storage: see setSoundsEnabled.
  }
}
