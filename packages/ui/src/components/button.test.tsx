import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Button } from "./button";

afterEach(cleanup);

describe("Button", () => {
  it("renders a labelled button that can receive keyboard focus", () => {
    render(<Button>Сохранить</Button>);
    const button = screen.getByRole("button", { name: "Сохранить" });
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it("while loading is disabled, aria-busy, shows a hidden spinner and keeps its name", () => {
    const { container, rerender } = render(<Button loading>Сохранить</Button>);
    const button = screen.getByRole("button", { name: "Сохранить" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    const icon = container.querySelector("svg");
    expect(icon?.getAttribute("aria-hidden")).toBe("true");
    expect(icon?.getAttribute("class")).toContain("animate-spin");

    rerender(<Button>Сохранить</Button>);
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(button.hasAttribute("aria-busy")).toBe(false);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("applies variant-specific classes", () => {
    const { rerender } = render(<Button variant="default">Ок</Button>);
    expect(screen.getByRole("button").className).toContain("bg-[linear-gradient(120deg,#6257D6,#4766CC)]");

    rerender(<Button variant="destructive">Ок</Button>);
    expect(screen.getByRole("button").className).toContain("bg-destructive");
    expect(screen.getByRole("button").className).not.toContain("bg-primary");
  });
});
