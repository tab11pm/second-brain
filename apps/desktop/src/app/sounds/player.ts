import { SAMPLE_URLS } from "./samples";
import { soundsEnabled, soundsVolume, VOLUME_GAIN, wavesOn } from "./settings";
import { VOICES, type SampleName, type VoiceName } from "./voices";
import { createWaveLayer, makeWaveBuffers, WAVE_FADE_IN_S, WAVE_FADE_OUT_S, WAVE_LEVEL, type WaveBuffers, type WaveLayer } from "./waves";

export interface SoundPlayer {
  play(voice: VoiceName): void;
  // The quiet waves while work runs (see use-waves.ts). Optional: a player without them is silent.
  setWaves?(on: boolean): void;
  refreshWaves?(): void;
}

export const silentPlayer: SoundPlayer = { play() {} };

export const MAX_VOICES = 6;
const GESTURES = ["pointerdown", "keydown"] as const;

export interface PlayerDeps {
  createContext: () => AudioContext | null;
  fetchBytes: (url: string) => Promise<ArrayBuffer>;
  urls: Record<SampleName, string>;
  enabled: () => boolean;
  wavesOn: () => boolean;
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
    wavesOn,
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
  // The waves: one layer at most. `fadeTimer` is set while it fades out, and the layer stops when it ends.
  private wanted = false;
  private wave: { layer: WaveLayer; fadeTimer: ReturnType<typeof setTimeout> | null } | null = null;
  private waveBuffers: WaveBuffers | null = null;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;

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
        this.syncWaves();
      });
  }

  private readonly onVisibility = (): void => {
    const ctx = this.ctx;
    if (ctx === null) return;
    if (document.visibilityState === "hidden") {
      this.syncWaves();
      // A wave that is fading out lets the fade finish first; a page back in view meanwhile keeps it.
      if (this.wave !== null) {
        this.suspendTimer = setTimeout(() => {
          this.suspendTimer = null;
          ctx.suspend().catch(() => {});
        }, WAVE_FADE_OUT_S * 1000);
      } else {
        ctx.suspend().catch(() => {});
      }
    } else {
      if (this.suspendTimer !== null) clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
      this.resume(false);
      this.syncWaves();
    }
  };

  // The waves play only while wanted, the context runs, the page is visible and both switches are on. They never
  // take a voice slot: they are a separate layer with their own gain.
  setWaves(on: boolean): void {
    this.wanted = on;
    this.syncWaves();
  }

  refreshWaves(): void {
    const wave = this.wave;
    if (wave !== null && wave.fadeTimer === null && this.wantsWaves()) {
      this.ramp(wave.layer.out.gain, this.waveLevel(), 0.1);
    } else {
      this.syncWaves();
    }
  }

  private wantsWaves(): boolean {
    return (
      this.wanted &&
      this.ctx !== null &&
      this.ctx.state === "running" &&
      document.visibilityState === "visible" &&
      this.deps.enabled() &&
      this.deps.wavesOn()
    );
  }

  private waveLevel(): number {
    return WAVE_LEVEL * this.deps.volumeGain();
  }

  private syncWaves(): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const wave = this.wave;
    if (this.wantsWaves()) {
      if (wave === null) {
        this.startWave(ctx);
      } else if (wave.fadeTimer !== null) {
        clearTimeout(wave.fadeTimer);
        wave.fadeTimer = null;
        this.ramp(wave.layer.out.gain, this.waveLevel(), WAVE_FADE_IN_S);
      }
      return;
    }
    if (wave !== null && wave.fadeTimer === null) {
      this.ramp(wave.layer.out.gain, 0, WAVE_FADE_OUT_S);
      wave.fadeTimer = setTimeout(() => {
        wave.layer.stop();
        if (this.wave === wave) this.wave = null;
      }, WAVE_FADE_OUT_S * 1000);
    }
  }

  private startWave(ctx: AudioContext): void {
    try {
      this.waveBuffers ??= makeWaveBuffers(ctx);
      const layer = createWaveLayer(ctx, this.waveBuffers, ctx.destination);
      layer.out.gain.value = 0;
      this.wave = { layer, fadeTimer: null };
      this.ramp(layer.out.gain, this.waveLevel(), WAVE_FADE_IN_S);
    } catch {
      // No device or no graph: the waves are silent and nothing else changes.
    }
  }

  // A ramp from the current value, so a change in the middle of a fade never clicks.
  private ramp(param: AudioParam, to: number, seconds: number): void {
    const now = this.ctx?.currentTime ?? 0;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(to, now + seconds);
  }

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
