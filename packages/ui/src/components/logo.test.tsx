import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Logo } from "./logo";

afterEach(cleanup);

describe("Logo", () => {
  it("uses the three-bar cut at 24 px and below", () => {
    const { container } = render(<Logo size={22} />);
    expect(container.querySelectorAll("rect")).toHaveLength(3);
  });

  it("uses the four-bar cut above 24 px", () => {
    const { container } = render(<Logo size={96} />);
    expect(container.querySelectorAll("rect")).toHaveLength(4);
  });

  it("is hidden from assistive technology", () => {
    const { container } = render(<Logo size={32} />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });
});
