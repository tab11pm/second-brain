import type { SoundPlayer } from "./player";
import type { VoiceName } from "./voices";

// A voice waits this long before it plays, so a voice that comes from the same action can replace it. A click's
// DOM change (dialog, list) lands within a frame or two; 30 ms keeps the delay of a tap short.
export const TAP_DELAY_MS = 30;
// De-duplication: the same voice twice, or a tap right after another voice, inside this window is dropped.
export const DEDUPE_MS = 60;
// A list closes because of its pick: the React commit that removes it can come well after the pick under load.
export const PICK_CLOSE_MS = 500;

// The pending slot keeps the higher one: a result beats open and close, those beat a tap.
const PRIORITY: Record<VoiceName, number> = {
  tap: 1,
  on: 2,
  off: 2,
  open: 2,
  close: 2,
  done: 3,
  start: 3,
  remove: 3,
  error: 3,
  found: 3,
  empty: 3,
  stage: 3,
};

export interface SoundScheduler extends SoundPlayer {
  // A press: a tap, unless a specific voice of the same action takes its place. `chosen`: an option was picked.
  tap(chosen?: boolean): void;
  // A pointer or key chose an option: its tap is never dropped, and the list closing on that choice is silent.
  pick(): void;
  cancel(): void;
  // Background work: plays at once and never takes the slot of a user action's voice.
  background(voice: VoiceName): void;
  // The waves of the Status screen; see use-waves.ts.
  setWaves(on: boolean): void;
  refreshWaves(): void;
}

// One pending slot for the whole app: clicks (through the document listener) and results (through the mutation
// cache, the background and the search) meet here, so one action gives one voice.
export function createSoundScheduler(sink: SoundPlayer): SoundScheduler {
  let pending: { voice: VoiceName; timer: ReturnType<typeof setTimeout> } | null = null;
  let pickedAt = -Infinity;
  let lastTapAt = -Infinity;
  let lastOtherAt = -Infinity;
  const lastByVoice = new Map<VoiceName, number>();

  const fire = (voice: VoiceName) => {
    const now = Date.now();
    if (now - (lastByVoice.get(voice) ?? -Infinity) < DEDUPE_MS) return;
    lastByVoice.set(voice, now);
    if (voice === "tap") lastTapAt = now;
    else lastOtherAt = now;
    sink.play(voice);
  };

  const request = (voice: VoiceName, chosen = false): void => {
    const now = Date.now();
    // Choosing an option closes its list: the choice is the sound, the close is not.
    if (voice === "close" && now - pickedAt < PICK_CLOSE_MS) return;
    if (voice === "tap" && !chosen && (now - lastOtherAt < DEDUPE_MS || now - lastTapAt < DEDUPE_MS)) return;
    // A chosen option is a separate action from the list that opened before it: it does not take the slot.
    if (chosen) {
      setTimeout(() => fire(voice), TAP_DELAY_MS);
      return;
    }
    if (pending !== null) {
      if (PRIORITY[pending.voice] > PRIORITY[voice]) return;
      clearTimeout(pending.timer);
    }
    const entry = {
      voice,
      timer: setTimeout(() => {
        if (pending === entry) pending = null;
        fire(voice);
      }, TAP_DELAY_MS),
    };
    pending = entry;
  };

  return {
    play: (voice) => request(voice),
    tap: (chosen = false) => request("tap", chosen),
    pick: () => {
      pickedAt = Date.now();
    },
    cancel: () => {
      if (pending !== null) clearTimeout(pending.timer);
      pending = null;
    },
    setWaves: (on) => sink.setWaves?.(on),
    refreshWaves: () => sink.refreshWaves?.(),
    background: (voice) => {
      if (Date.now() - (lastByVoice.get(voice) ?? -Infinity) < DEDUPE_MS) return;
      lastByVoice.set(voice, Date.now());
      sink.play(voice);
    },
  };
}
