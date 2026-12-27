import { SAMPLE_URLS } from "./samples";
import { soundsEnabled, soundsVolume, VOLUME_GAIN } from "./settings";
import { VOICES, type SampleName, type VoiceName } from "./voices";

export interface SoundPlayer {
  play(voice: VoiceName): void;
}

export const silentPlayer: SoundPlayer = { play() {} };

export const MAX_VOICES = 6;
const GESTURES = ["pointerdown", "keydown"] as const;

export interface PlayerDeps {
  createContext: () => AudioContext | null;
  fetchBytes: (url: string) => Promise<ArrayBuffer>;
  urls: Record<SampleName, string>;
  enabled: () => boolean;
  volumeGain: () => number;
}

export function browserAudioContext(): AudioContext | null {
  const Ctor = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export function browserDeps(): PlayerDeps {
  return {
    createContext: browserAudioContext,
    fetchBytes: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`sound ${url}: ${res.status}`);
      return res.arrayBuffer();
    },
    urls: SAMPLE_URLS,
    enabled: soundsEnabled,
    volumeGain: () => VOLUME_GAIN[soundsVolume()],
  };
}

// One AudioContext for the app. Samples are fetched and decoded once in start(); a sound whose sample is
// not ready yet is skipped, never queued. The context runs only while the page is visible: a suspended one is
// silent and holds no audio device. Every failure (no device, no AudioContext, bad file) is silent.
const RESUME_WAIT_MS = 150;

export class SoundEngine implements SoundPlayer {
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<SampleName, AudioBuffer>();
  private active = 0;
  private started = false;
  // A resume started by the first gesture: a voice requested meanwhile waits for it, if it is quick.
  private resuming: Promise<void> | null = null;
  private resumeFromGesture = false;
  private resumeStartedAt = -Infinity;

  constructor(private readonly deps: PlayerDeps = browserDeps()) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    let ctx: AudioContext | null;
    try {
      ctx = this.deps.createContext();
    } catch {
      ctx = null;
    }
    if (!ctx) return;
    this.ctx = ctx;
    // Browsers keep a context suspended until a user gesture; the first one resumes it.
    const onGesture = () => {
      for (const type of GESTURES) window.removeEventListener(type, onGesture, true);
      this.resume(true);
    };
    for (const type of GESTURES) window.addEventListener(type, onGesture, true);
    document.addEventListener("visibilitychange", this.onVisibility);
    for (const [name, url] of Object.entries(this.deps.urls) as [SampleName, string][]) {
      this.deps
        .fetchBytes(url)
        .then((bytes) => ctx.decodeAudioData(bytes))
        .then((buffer) => {
          this.buffers.set(name, buffer);
        })
        .catch(() => {});
    }
  }

  play(voice: VoiceName): void {
    const ctx = this.ctx;
    if (ctx === null || !this.deps.enabled()) return;
    if (ctx.state === "running") {
      this.emit(voice);
      return;
    }
    // Only the gesture that resumes the context may still sound, and only if the resume is quick.
    const resuming = this.resuming;
    if (resuming === null || !this.resumeFromGesture) return;
    const started = this.resumeStartedAt;
    void resuming.then(() => {
      if (ctx.state === "running" && Date.now() - started < RESUME_WAIT_MS) this.emit(voice);
    });
  }

  private resume(fromGesture: boolean): void {
    const ctx = this.ctx;
    if (ctx === null || ctx.state === "running" || this.resuming !== null) return;
    this.resumeFromGesture = fromGesture;
    this.resumeStartedAt = Date.now();
    this.resuming = Promise.resolve()
      .then(() => ctx.resume())
      .catch(() => {})
      .then(() => {
        this.resuming = null;
      });
  }

  private readonly onVisibility = (): void => {
    const ctx = this.ctx;
    if (ctx === null) return;
    if (document.visibilityState === "hidden") {
      ctx.suspend().catch(() => {});
    } else {
      this.resume(false);
    }
  };

  private emit(voice: VoiceName): void {
    const ctx = this.ctx;
    if (ctx === null || ctx.state !== "running") return;
    const { sample, gain, rate } = VOICES[voice];
    const buffer = this.buffers.get(sample);
    if (buffer === undefined || this.active >= MAX_VOICES) return;
    try {
      const source = ctx.createBufferSource();
      const amp = ctx.createGain();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      amp.gain.value = Math.min(1, gain * this.deps.volumeGain());
      source.connect(amp).connect(ctx.destination);
      source.onended = () => {
        this.active -= 1;
        source.disconnect();
        amp.disconnect();
      };
      source.start();
      this.active += 1;
    } catch {
      // A closed context or a missing device: the sound is dropped and the action goes on.
    }
  }
}
