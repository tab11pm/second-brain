// The waves: pink noise in two bands, a body that is always there and a foam that appears on the crest. Two wave
// shapes of unrelated periods drive the swell. Built with the app's one AudioContext; nothing is loaded from disk.

// Level before the volume setting; the listening check sets it (crest about -36 dB A-weighted at normal volume).
export const WAVE_LEVEL = 0.095;
export const WAVE_FADE_IN_S = 2;
export const WAVE_FADE_OUT_S = 1.5;

const NOISE_S = 10;
// The loop's end is blended into its start over this tail, so the wrap does not click.
const TAIL_S = 0.8;
// Laptop speakers cannot play what is below this, so the noise does not spend level there.
const HIGH_PASS_HZ = 120;
const BODY_HZ = 600;
// Centre of the foam band, 900 to 3500 Hz with low Q: soft slopes, nothing that whistles.
const FOAM_HZ = 1775;
const FOAM_Q = 0.7;
// Wave shapes in seconds: rise, slower fall, calm. The periods (9 s and 13 s) are unrelated.
const SWELLS = [
  { rise: 3, fall: 5.5, calm: 0.5 },
  { rise: 4, fall: 7.5, calm: 1.5 },
];
// The context accepts buffers from 3 kHz; a swell is smooth, so linear playback resampling is enough.
const SWELL_RATE = 3000;

type BufferCtx = Pick<AudioContext, "sampleRate" | "createBuffer">;

export interface WaveBuffers {
  noise: AudioBuffer;
  swells: AudioBuffer[];
}

// Paul Kellet's economy pink filter, then a one-pole high-pass at HIGH_PASS_HZ.
function pinkNoise(length: number, sampleRate: number): Float32Array {
  const out = new Float32Array(length);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  const rc = 1 / (2 * Math.PI * HIGH_PASS_HZ);
  const a = rc / (rc + 1 / sampleRate);
  let hp = 0;
  let prev = 0;
  for (let i = 0; i < length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    hp = a * (hp + pink - prev);
    prev = pink;
    out[i] = hp;
  }
  return out;
}

// One period of a wave: a raised-cosine rise, a slower raised-cosine fall, then calm. Both ends are zero, so the
// loop is continuous.
function swellBuffer(ctx: BufferCtx, rise: number, fall: number, calm: number): AudioBuffer {
  const len = Math.round((rise + fall + calm) * SWELL_RATE);
  const data = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / SWELL_RATE;
    if (t < rise) data[i] = 0.5 - 0.5 * Math.cos((Math.PI * t) / rise);
    else if (t < rise + fall) data[i] = 0.5 + 0.5 * Math.cos((Math.PI * (t - rise)) / fall);
  }
  const buffer = ctx.createBuffer(1, len, SWELL_RATE);
  buffer.copyToChannel(data, 0);
  return buffer;
}

// Built once on first use and kept by the engine.
export function makeWaveBuffers(ctx: BufferCtx): WaveBuffers {
  const n = Math.round(ctx.sampleRate * NOISE_S);
  const f = Math.round(ctx.sampleRate * TAIL_S);
  const raw = pinkNoise(n + f, ctx.sampleRate);
  const loop = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    loop[i] = i < f ? raw[i]! * (i / f) + raw[n + i]! * (1 - i / f) : raw[i]!;
    sum += loop[i]! * loop[i]!;
  }
  // A fixed RMS, so WAVE_LEVEL alone sets the level.
  const scale = 0.2 / Math.sqrt(sum / n || 1);
  for (let i = 0; i < n; i++) loop[i] = loop[i]! * scale;
  const noise = ctx.createBuffer(1, n, ctx.sampleRate);
  noise.copyToChannel(loop, 0);
  return { noise, swells: SWELLS.map((s) => swellBuffer(ctx, s.rise, s.fall, s.calm)) };
}

export interface WaveLayer {
  out: GainNode;
  stop(): void;
}

// Body: low band with a gentle swell. Foam: a band that rises only with the swells. Both come from the same noise.
export function createWaveLayer(ctx: AudioContext, buffers: WaveBuffers, destination: AudioNode): WaveLayer {
  const noise = ctx.createBufferSource();
  noise.buffer = buffers.noise;
  noise.loop = true;
  const body = ctx.createBiquadFilter();
  body.type = "lowpass";
  body.frequency.value = BODY_HZ;
  body.Q.value = 0.7;
  const foam = ctx.createBiquadFilter();
  foam.type = "bandpass";
  foam.frequency.value = FOAM_HZ;
  foam.Q.value = FOAM_Q;
  const bodyGain = ctx.createGain();
  bodyGain.gain.value = 0.6;
  const foamGain = ctx.createGain();
  foamGain.gain.value = 0;
  const out = ctx.createGain();
  out.gain.value = 0;

  noise.connect(body).connect(bodyGain).connect(out);
  noise.connect(foam).connect(foamGain).connect(out);
  out.connect(destination);

  const sources: AudioBufferSourceNode[] = [noise];
  const nodes: AudioNode[] = [body, foam, bodyGain, foamGain, out];
  for (const buffer of buffers.swells) {
    const swell = ctx.createBufferSource();
    swell.buffer = buffer;
    swell.loop = true;
    const toBody = ctx.createGain();
    toBody.gain.value = 0.15;
    const toFoam = ctx.createGain();
    toFoam.gain.value = 0.8;
    // An AudioParam sums its inputs: the body and foam levels follow the two swells.
    swell.connect(toBody).connect(bodyGain.gain);
    swell.connect(toFoam).connect(foamGain.gain);
    sources.push(swell);
    nodes.push(toBody, toFoam);
  }
  for (const source of sources) source.start();
  nodes.push(...sources);
  return {
    out,
    stop() {
      for (const source of sources) source.stop();
      for (const node of nodes) node.disconnect();
    },
  };
}
