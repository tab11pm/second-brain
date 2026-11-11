// Browser APIs that jsdom lacks and the ui kit (Radix) needs on first render. Each stub is only a
// fallback: a real implementation, when present, is left alone.

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

const proto = Element.prototype as Partial<Element>;
proto.hasPointerCapture ??= () => false;
proto.setPointerCapture ??= () => {};
proto.releasePointerCapture ??= () => {};
proto.scrollIntoView ??= () => {};
