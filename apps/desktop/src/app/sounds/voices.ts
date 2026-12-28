// Few short samples, many voices: a voice is a sample played at a pitch (playback rate) and a gain.
// Samples and the idea come from the Unloop app (design/interface-sounds.py there).

export type SampleName = "ui_tap" | "ui_rise" | "ui_ember" | "ui_gulp" | "exit_glass" | "capsule_close";

export type VoiceName =
  | "tap"
  | "on"
  | "off"
  | "open"
  | "close"
  | "start"
  | "done"
  | "remove"
  | "error"
  | "found"
  | "empty"
  | "stage";

export interface Voice {
  sample: SampleName;
  gain: number;
  rate: number;
}

export const VOICES: Record<VoiceName, Voice> = {
  tap: { sample: "ui_tap", gain: 0.42, rate: 1 },
  on: { sample: "ui_tap", gain: 0.48, rate: 1.18 },
  off: { sample: "ui_tap", gain: 0.48, rate: 0.84 },
  open: { sample: "ui_rise", gain: 0.34, rate: 1.7 },
  close: { sample: "capsule_close", gain: 0.34, rate: 1.15 },
  start: { sample: "ui_rise", gain: 0.46, rate: 1 },
  done: { sample: "exit_glass", gain: 0.5, rate: 0.93 },
  remove: { sample: "ui_gulp", gain: 0.4, rate: 0.95 },
  error: { sample: "ui_gulp", gain: 0.42, rate: 0.8 },
  found: { sample: "ui_ember", gain: 0.24, rate: 1.2 },
  empty: { sample: "ui_ember", gain: 0.24, rate: 0.75 },
  stage: { sample: "ui_ember", gain: 0.3, rate: 1.3 },
};
