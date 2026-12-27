import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserAudioContext, MAX_VOICES, SoundEngine, type PlayerDeps } from "./player";
import { SAMPLE_URLS } from "./samples";
import type { SampleName } from "./voices";

class FakeSource {
  buffer: unknown = null;
  playbackRate = { value: 1 };
  onended: (() => void) | null = null;
  started = false;
  connect(node: unknown) {
    return node;
  }
  disconnect() {}
  start() {
    this.started = true;
  }
}

interface FakeOptions {
  state?: "running" | "suspended";
  failDecode?: boolean;
  startThrows?: boolean;
  // How long resume() takes, in ms of fake time.
  resumeMs?: number;
}

function fakeContext(opts: FakeOptions = {}) {
  const sources: FakeSource[] = [];
  const gains: { gain: { value: number } }[] = [];
  const ctx = {
    destination: {},
    state: opts.state ?? "running",
    resume: vi.fn(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            ctx.state = "running";
            resolve();
          }, opts.resumeMs ?? 0),
        ),
    ),
    suspend: vi.fn(async () => {
      ctx.state = "suspended";
    }),
    decodeAudioData: vi.fn(async () => {
      if (opts.failDecode) throw new Error("bad file");
      return { duration: 1 };
    }),
    createBufferSource: () => {
      const source = new FakeSource();
      if (opts.startThrows)
        source.start = () => {
          throw new Error("no device");
        };
      sources.push(source);
      return source;
    },
    createGain: () => {
      const gain = { gain: { value: 1 }, connect: (n: unknown) => n, disconnect() {} };
      gains.push(gain);
      return gain;
    },
  };
  return { ctx, sources, gains };
}

// Lets the fetch and decode promises settle (real timers).
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function deps(over: Partial<PlayerDeps> & { ctx?: unknown } = {}): PlayerDeps {
  const { ctx, ...rest } = over;
  return {
    createContext: () => (ctx ?? null) as AudioContext | null,
    fetchBytes: async () => new ArrayBuffer(8),
    urls: Object.fromEntries(Object.keys(SAMPLE_URLS).map((k) => [k, `/${k}.wav`])) as Record<SampleName, string>,
    enabled: () => true,
    volumeGain: () => 1,
    ...rest,
  };
}

const gesture = () => window.dispatchEvent(new Event("pointerdown"));

describe("SoundEngine", () => {
  let fake: ReturnType<typeof fakeContext>;
  beforeEach(() => {
    fake = fakeContext();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("plays a loaded voice at its pitch (playback rate) and gain", async () => {
    const engine = new SoundEngine(deps({ ctx: fake.ctx }));
    engine.start();
    await flush();
    engine.play("open");
    expect(fake.sources).toHaveLength(1);
    expect(fake.sources[0]!.started).toBe(true);
    expect(fake.sources[0]!.playbackRate.value).toBe(1.7);
    expect(fake.gains[0]!.gain.value).toBeCloseTo(0.34);
  });

  it("caps the gain at 1 with a louder volume", async () => {
    const engine = new SoundEngine(deps({ ctx: fake.ctx, volumeGain: () => 3 }));
    engine.start();
    await flush();
    engine.play("done");
    expect(fake.gains[0]!.gain.value).toBe(1);
  });

  it("a sound whose sample is not loaded yet is skipped and never replayed later", async () => {
    let release!: () => void;
    const engine = new SoundEngine(
      deps({
        ctx: fake.ctx,
        fetchBytes: (url) =>
          url.includes("ui_tap")
            ? new Promise<ArrayBuffer>((resolve) => (release = () => resolve(new ArrayBuffer(8))))
            : Promise.resolve(new ArrayBuffer(8)),
      }),
    );
    engine.start();
    engine.play("tap");
    expect(fake.sources).toHaveLength(0);
    release();
    await flush();
    expect(fake.sources).toHaveLength(0);
    engine.play("tap");
    expect(fake.sources).toHaveLength(1);
  });

  it("a failed decode or fetch is silent and throws nothing", async () => {
    const decoding = fakeContext({ failDecode: true });
    new SoundEngine(deps({ ctx: decoding.ctx })).start();
    await flush();
    const failing = new SoundEngine(deps({ ctx: fake.ctx, fetchBytes: () => Promise.reject(new Error("404")) }));
    failing.start();
    await flush();
    expect(() => failing.play("tap")).not.toThrow();
    expect(fake.sources).toHaveLength(0);
  });

  it("no AudioContext (jsdom) means every play is a no-op", () => {
    const engine = new SoundEngine(deps({ ctx: undefined }));
    expect(() => {
      engine.start();
      engine.play("tap");
    }).not.toThrow();
  });

  it("a context that throws on creation is treated as no AudioContext", () => {
    const engine = new SoundEngine(
      deps({
        createContext: () => {
          throw new Error("no audio device");
        },
      }),
    );
    expect(() => {
      engine.start();
      engine.play("tap");
    }).not.toThrow();
  });

  it("a source that cannot start is dropped and does not hold a voice", async () => {
    const broken = fakeContext({ startThrows: true });
    const engine = new SoundEngine(deps({ ctx: broken.ctx }));
    engine.start();
    await flush();
    for (let i = 0; i < MAX_VOICES + 2; i++) expect(() => engine.play("tap")).not.toThrow();
    const working = fakeContext();
    const ok = new SoundEngine(deps({ ctx: working.ctx }));
    ok.start();
    await flush();
    for (let i = 0; i < MAX_VOICES; i++) ok.play("tap");
    expect(working.sources).toHaveLength(MAX_VOICES);
  });

  it("at most six voices at once; a finished one frees its place", async () => {
    const engine = new SoundEngine(deps({ ctx: fake.ctx }));
    engine.start();
    await flush();
    for (let i = 0; i < MAX_VOICES + 1; i++) engine.play("tap");
    expect(fake.sources).toHaveLength(MAX_VOICES);
    fake.sources[0]!.onended?.();
    engine.play("tap");
    expect(fake.sources).toHaveLength(MAX_VOICES + 1);
  });

  it("the setting off is silent", async () => {
    let on = false;
    const engine = new SoundEngine(deps({ ctx: fake.ctx, enabled: () => on }));
    engine.start();
    await flush();
    engine.play("tap");
    expect(fake.sources).toHaveLength(0);
    on = true;
    engine.play("tap");
    expect(fake.sources).toHaveLength(1);
  });

  it("a suspended context is silent: nothing is queued for the resume", async () => {
    const suspended = fakeContext({ state: "suspended" });
    const engine = new SoundEngine(deps({ ctx: suspended.ctx }));
    engine.start();
    await flush();
    engine.play("tap");
    expect(suspended.sources).toHaveLength(0);
  });

  it("the first gesture resumes; a voice that waits for a quick resume (under 150 ms) plays", async () => {
    vi.useFakeTimers();
    const quick = fakeContext({ state: "suspended", resumeMs: 20 });
    const engine = new SoundEngine(deps({ ctx: quick.ctx }));
    engine.start();
    await vi.advanceTimersByTimeAsync(0);
    gesture();
    engine.play("tap");
    expect(quick.sources).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(50);
    expect(quick.ctx.resume).toHaveBeenCalledTimes(1);
    expect(quick.sources).toHaveLength(1);
  });

  it("a resume that takes 150 ms or more skips the voice that waited for it", async () => {
    vi.useFakeTimers();
    const slow = fakeContext({ state: "suspended", resumeMs: 200 });
    const engine = new SoundEngine(deps({ ctx: slow.ctx }));
    engine.start();
    await vi.advanceTimersByTimeAsync(0);
    gesture();
    engine.play("tap");
    await vi.advanceTimersByTimeAsync(300);
    expect(slow.ctx.state).toBe("running");
    expect(slow.sources).toHaveLength(0);
    // Later sounds play normally once the context runs.
    engine.play("tap");
    expect(slow.sources).toHaveLength(1);
  });

  it("the page hidden suspends the context; visible resumes it (no gesture needed)", async () => {
    const engine = new SoundEngine(deps({ ctx: fake.ctx }));
    engine.start();
    await flush();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flush();
    expect(fake.ctx.suspend).toHaveBeenCalledTimes(1);
    expect(fake.ctx.state).toBe("suspended");
    engine.play("tap");
    expect(fake.sources).toHaveLength(0);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(fake.ctx.resume).toHaveBeenCalledTimes(1);
    engine.play("tap");
    expect(fake.sources).toHaveLength(1);
  });

  it("start is idempotent: one context, samples fetched once", async () => {
    const createContext = vi.fn(() => fake.ctx as unknown as AudioContext);
    const fetchBytes = vi.fn(async () => new ArrayBuffer(8));
    const engine = new SoundEngine(deps({ createContext, fetchBytes }));
    engine.start();
    engine.start();
    await flush();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(fetchBytes).toHaveBeenCalledTimes(Object.keys(SAMPLE_URLS).length);
  });
});

describe("samples", () => {
  it("every voice's sample is imported as a wav URL, never inlined as data:", () => {
    const urls = Object.values(SAMPLE_URLS);
    expect(urls).toHaveLength(6);
    for (const url of urls) {
      expect(url).toMatch(/\.wav(\?.*)?$/);
      expect(url.startsWith("data:")).toBe(false);
    }
  });
});

describe("browserAudioContext", () => {
  it("is null where AudioContext is missing", () => {
    expect(browserAudioContext()).toBeNull();
  });
});
