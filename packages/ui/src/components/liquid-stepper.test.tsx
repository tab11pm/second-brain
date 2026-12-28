import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiquidStepper, type LiquidStep } from "./liquid-stepper";

const steps: LiquidStep[] = [
  { label: "Сбор", done: 3, total: 4, active: true, value: "3 из 4", caption: "сессий прочитано" },
  { label: "Индексация", done: 0, total: 1, caption: "ждёт сбора" },
  { label: "AI-обработка", done: 0, total: 0, caption: "нет задач", note: "Модель не настроена" },
];

// The user's real screen: 966 of 968 must count as full.
const real: LiquidStep[] = [
  { label: "Сбор", done: 966, total: 968, value: "966 из 968", caption: "сессий" },
  { label: "Индексация", done: 53504, total: 53504, value: "53504 из 53504", caption: "документов" },
  { label: "AI-обработка", done: 0, total: 25521, value: "0 из 25521", caption: "ждёт" },
];

const waistOpacity = (container: HTMLElement) =>
  [...container.querySelectorAll<SVGRectElement>('rect[fill*="-wg-"]')].map((r) => r.getAttribute("opacity"));

// jsdom has no layout: give each pill a width and a slot so the geometry is real.
const PILL_W = 240;
const SLOT = 252;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(PILL_W);
  vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) {
    const col = this.parentElement;
    const row = col?.parentElement;
    return (row ? Array.prototype.indexOf.call(row.children, col) : 0) * SLOT;
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as { matchMedia?: unknown }).matchMedia;
});

// Frames run as timers so the springs can be stepped with fake time.
function fakeFrames() {
  vi.useFakeTimers();
  // The frame clock follows the fake timers, so dt in the spring loop is 16ms per frame.
  let clock = 0;
  const raf = vi.fn((cb: FrameRequestCallback) => setTimeout(() => cb((clock += 16)), 16) as unknown as number);
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  return raf;
}

describe("LiquidStepper", () => {
  it("exposes each stage as a labelled progressbar, hides the svg, and drifts only the partial front", () => {
    const { container } = render(<LiquidStepper steps={steps} />);
    expect(screen.getByRole("progressbar", { name: "Сбор" }).getAttribute("aria-valuenow")).toBe("75");
    expect(screen.getByRole("progressbar", { name: "Индексация" }).getAttribute("aria-valuenow")).toBe("0");
    expect(screen.getByText("Модель не настроена")).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    // Only the partly filled step has a wave that drifts.
    expect(container.querySelectorAll(".liquid-drift")).toHaveLength(1);
  });

  it("shows the count inside the pill and the caption under it", () => {
    render(<LiquidStepper steps={steps} />);
    expect(screen.getByText("3 из 4")).toBeTruthy();
    expect(screen.getByText("сессий прочитано")).toBeTruthy();
  });

  it("draws one waist between each pair of pills", () => {
    const { container } = render(<LiquidStepper steps={steps} />);
    expect(container.querySelectorAll('linearGradient[id*="-wg-"]')).toHaveLength(steps.length - 1);
  });

  it("joins 966 of 968 with a full liquid next to liquid, and leaves the empty pair apart", () => {
    const { container } = render(<LiquidStepper steps={real} />);
    expect(waistOpacity(container)).toEqual(["1.000", "0.000"]);
  });

  it("does not join from a step below 0.97", () => {
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 96, total: 100, caption: "" }, { label: "b", done: 50, total: 100, caption: "" }]} />,
    );
    expect(waistOpacity(container)).toEqual(["0.000"]);
  });

  it("keeps a full step apart from an empty one at rest", () => {
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    expect(waistOpacity(container)).toEqual(["0.000"]);
  });

  it("connects a full step to an empty one on hover, and disconnects when the pointer leaves", () => {
    fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    const joint = PILL_W + (SLOT - PILL_W) / 2;
    fireEvent.pointerMove(root, { clientX: joint, clientY: 38, pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(6000));
    expect(waistOpacity(container)).toEqual(["1.000"]);
    fireEvent.pointerLeave(root);
    act(() => vi.advanceTimersByTime(6000));
    expect(waistOpacity(container)).toEqual(["0.000"]);
  });

  it("ignores touch pointers, so touch and keyboard never depend on hover", () => {
    fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    fireEvent.pointerMove(root, { clientX: PILL_W + 6, clientY: 38, pointerType: "touch" });
    act(() => vi.advanceTimersByTime(3000));
    expect(waistOpacity(container)).toEqual(["0.000"]);
  });

  it("changes states at once under reduced motion, with no frames requested", () => {
    const raf = fakeFrames();
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduce"), media: query })) as unknown as typeof window.matchMedia;
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    raf.mockClear();
    fireEvent.pointerMove(root, { clientX: PILL_W + 6, clientY: 38, pointerType: "mouse" });
    expect(waistOpacity(container)).toEqual(["1.000"]);
    fireEvent.pointerLeave(root);
    expect(waistOpacity(container)).toEqual(["0.000"]);
    expect(raf).not.toHaveBeenCalled();
  });

  it("stops the frame loop once the springs settle", () => {
    const raf = fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    fireEvent.pointerMove(root, { clientX: PILL_W + 6, clientY: 38, pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(3000));
    act(() => vi.advanceTimersByTime(6000));
    raf.mockClear();
    act(() => vi.advanceTimersByTime(2000));
    expect(raf).not.toHaveBeenCalled();
  });

  it("removes the pointer listeners and stops frames on unmount", () => {
    const raf = fakeFrames();
    const { container, unmount } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    fireEvent.pointerMove(root, { clientX: PILL_W + 6, clientY: 38, pointerType: "mouse" });
    unmount();
    raf.mockClear();
    expect(() => root.dispatchEvent(new Event("pointermove"))).not.toThrow();
    expect(raf).not.toHaveBeenCalled();
  });

  it("renders without ResizeObserver or layout, as in jsdom", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    vi.restoreAllMocks();
    expect(() => render(<LiquidStepper steps={real} />)).not.toThrow();
  });

  it("holds the next liquid until its joint has connected, then pours it through the waist", () => {
    fakeFrames();
    const full = { label: "a", done: 10, total: 10, caption: "" };
    const { container, rerender } = render(<LiquidStepper steps={[full, { label: "b", done: 0, total: 10, caption: "" }]} />);
    rerender(<LiquidStepper steps={[full, { label: "b", done: 4, total: 10, caption: "" }]} />);
    const liquidVisible = () => container.querySelectorAll("g[visibility]")[1]?.getAttribute("visibility") === "visible";
    let connectedAt = -1;
    let visibleAt = -1;
    for (let t = 16; t <= 1200; t += 16) {
      act(() => vi.advanceTimersByTime(16));
      if (connectedAt < 0 && Number(waistOpacity(container)[0]) >= 0.75) connectedAt = t;
      if (visibleAt < 0 && liquidVisible()) visibleAt = t;
    }
    // The caps connect first, in about 250-350 ms, and only then does the liquid show.
    expect(connectedAt).toBeGreaterThanOrEqual(200);
    expect(connectedAt).toBeLessThanOrEqual(400);
    expect(visibleAt).toBeGreaterThanOrEqual(connectedAt);
  });

  it("holds only the first fill of a step: later fills start at once", () => {
    fakeFrames();
    const full = { label: "a", done: 10, total: 10, caption: "" };
    const step = (done: number) => ({ label: "b", done, total: 10, caption: "" });
    const { container, rerender } = render(<LiquidStepper steps={[full, step(0)]} />);
    rerender(<LiquidStepper steps={[full, step(4)]} />);
    act(() => vi.advanceTimersByTime(3000));
    rerender(<LiquidStepper steps={[full, step(0)]} />);
    act(() => vi.advanceTimersByTime(3000));
    rerender(<LiquidStepper steps={[full, step(4)]} />);
    act(() => vi.advanceTimersByTime(16));
    expect(container.querySelectorAll("g[visibility]")[1]?.getAttribute("visibility")).toBe("visible");
  });

  it.each([
    ["pointer over the pill", 60],
    ["pointer below the pills, the largest lean", 110],
  ])("settles within 1.2 s after the pointer stops (%s)", (_name, clientY) => {
    const raf = fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 10, total: 10, caption: "" }, { label: "b", done: 0, total: 10, caption: "" }]} />,
    );
    const root = container.firstElementChild as HTMLElement;
    fireEvent.pointerMove(root, { clientX: PILL_W + 6, clientY, pointerType: "mouse" });
    act(() => vi.advanceTimersByTime(3000));
    // Count from the moment the pointer leaves: the last frame request marks the end of the motion.
    let calls = raf.mock.calls.length;
    fireEvent.pointerLeave(root);
    let lastRequest = 0;
    for (let t = 16; t <= 3000; t += 16) {
      act(() => vi.advanceTimersByTime(16));
      if (raf.mock.calls.length !== calls) {
        calls = raf.mock.calls.length;
        lastRequest = t;
      }
    }
    expect(lastRequest).toBeGreaterThan(0);
    expect(lastRequest).toBeLessThanOrEqual(1200);
  });

  it("draws a started step (4 of 25527) with a visible, drifting front", () => {
    fakeFrames();
    const tiny: LiquidStep[] = [
      { label: "Сбор", done: 1353, total: 1353, value: "1353 из 1353", caption: "" },
      { label: "Индексация", done: 53680, total: 53680, value: "53 680 из 53 680", caption: "" },
      { label: "AI-обработка", done: 4, total: 25527, value: "4 из 25 527", caption: "карточек" },
    ];
    const { container } = render(<LiquidStepper steps={tiny} />);
    const liquid = container.querySelectorAll("g[visibility]")[2];
    expect(liquid?.getAttribute("visibility")).toBe("visible");
    // Only the started step drifts; the full ones are still.
    expect(container.querySelectorAll(".liquid-drift")).toHaveLength(1);
    expect(container.querySelector(".liquid-drift")?.closest("[clip-path]")?.getAttribute("clip-path")).toContain("-pc-2");
    // The aria value is the real ratio, not the drawn one.
    expect(screen.getByRole("progressbar", { name: "AI-обработка" }).getAttribute("aria-valuetext")).toBe("4 из 25 527, карточек");
  });

  it("hides an empty step and keeps a complete step still, with its cover on", () => {
    fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 1, total: 1, caption: "" }, { label: "b", done: 0, total: 25527, caption: "" }]} />,
    );
    expect(container.querySelectorAll("g[visibility]")[1]?.getAttribute("visibility")).toBe("hidden");
    expect(container.querySelectorAll(".liquid-drift")).toHaveLength(0);
    const covers = [...container.querySelectorAll<SVGRectElement>("g[clip-path] > rect[opacity]")];
    expect(covers[0]?.getAttribute("opacity")).toBe("1");
    expect(covers[1]?.getAttribute("opacity")).toBe("0");
  });

  it("keeps the cover off until real completion, so the wave stays visible at 0.99", () => {
    fakeFrames();
    const { container } = render(
      <LiquidStepper steps={[{ label: "a", done: 99, total: 100, caption: "" }]} />,
    );
    const cover = container.querySelector<SVGRectElement>("g[clip-path] > rect[opacity]");
    expect(cover?.getAttribute("opacity")).toBe("0");
  });
});

describe("LiquidStepper: the light of an active step", () => {
  it("an active step has its moving light over the liquid and under the text; an idle one has it too (hidden and paused by CSS)", () => {
    const { container } = render(
      <LiquidStepper
        steps={[
          { label: "Сбор", done: 10, total: 10, active: true, value: "10", caption: "сессий" },
          { label: "Индексация", done: 10, total: 10, caption: "документов" },
          { label: "AI-обработка", done: 0, total: 25527, active: true, value: "0", caption: "карточек" },
        ]}
      />,
    );
    const lights = container.querySelectorAll<HTMLElement>(".liquid-light");
    expect(lights).toHaveLength(3);
    for (const light of lights) {
      expect(light.getAttribute("aria-hidden")).toBe("true");
      // 6 periods x 2 crests x 9 nested shapes.
      expect(light.querySelectorAll("svg.liquid-light-wave > path")).toHaveLength(108);
    }
    const bars = [...container.querySelectorAll<HTMLElement>('[role="progressbar"]')];
    expect(bars.map((b) => b.hasAttribute("data-active"))).toEqual([true, false, true]);
    // The light sits in its own pill, before the label, so the text paints on top.
    expect(lights[0]!.parentElement).toBe(bars[0]);
    expect(lights[0]!.nextElementSibling?.textContent).toContain("Сбор");
    expect(lights[0]!.querySelector("path")!.getAttribute("fill")).toBe("#a79cf5");
    expect(screen.getByRole("progressbar", { name: "Сбор" }).textContent).toContain("10");
  });
});
