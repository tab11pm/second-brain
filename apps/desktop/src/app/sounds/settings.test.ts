import { afterEach, describe, expect, it, vi } from "vitest";
import { setSoundsEnabled, setSoundsVolume, setWavesOn, soundsEnabled, soundsVolume, VOLUME_GAIN, wavesOn } from "./settings";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("sounds settings", () => {
  it("default: on, normal volume", () => {
    expect(soundsEnabled()).toBe(true);
    expect(soundsVolume()).toBe("normal");
  });

  it("stores the switch and the volume in localStorage", () => {
    setSoundsEnabled(false);
    setSoundsVolume("loud");
    expect(localStorage.getItem("sb-sounds")).toBe("0");
    expect(soundsEnabled()).toBe(false);
    expect(soundsVolume()).toBe("loud");
  });

  it("an unknown stored volume falls back to normal", () => {
    localStorage.setItem("sb-sounds-volume", "deafening");
    expect(soundsVolume()).toBe("normal");
  });

  it("blocked storage keeps the defaults and throws nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => setSoundsEnabled(false)).not.toThrow();
    expect(soundsEnabled()).toBe(true);
    expect(soundsVolume()).toBe("normal");
  });

  it("the gains are the spec's: quiet half, normal, loud 1.6", () => {
    expect(VOLUME_GAIN).toEqual({ quiet: 0.5, normal: 1, loud: 1.6 });
  });
});

describe("waves setting", () => {
  it("is on by default and stored under sb-sounds-waves", () => {
    expect(wavesOn()).toBe(true);
    setWavesOn(false);
    expect(localStorage.getItem("sb-sounds-waves")).toBe("0");
    expect(wavesOn()).toBe(false);
    setWavesOn(true);
    expect(wavesOn()).toBe(true);
  });

  it("blocked storage keeps the default and throws nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => setWavesOn(false)).not.toThrow();
    expect(wavesOn()).toBe(true);
  });
});
