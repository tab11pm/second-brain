import { describe, expect, it } from "vitest";
import { noDemoModules } from "./no-demo-plugin";

type Hook = (this: { error(message: string): never }, id: string) => unknown;
const ctx = {
  error: (message: string): never => {
    throw new Error(message);
  },
};
const hook = (name: "load" | "resolveId") => noDemoModules()[name] as unknown as Hook;

describe("noDemoModules", () => {
  it("fails the build on a demo module", () => {
    const id = "/home/kisa/Projects/second-brain/apps/desktop/src/demo/boot.ts";
    expect(() => hook("load").call(ctx, id)).toThrow("demo module in the Electron bundle");
    expect(() => hook("resolveId").call(ctx, id)).toThrow("demo module in the Electron bundle");
  });

  it("lets other modules through", () => {
    const id = "/home/kisa/Projects/second-brain/apps/desktop/src/app/App.tsx";
    expect(hook("load").call(ctx, id)).toBeNull();
    expect(hook("resolveId").call(ctx, id)).toBeNull();
  });
});
