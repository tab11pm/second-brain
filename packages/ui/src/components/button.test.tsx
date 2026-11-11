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

  it("applies variant-specific classes", () => {
    const { rerender } = render(<Button variant="default">Ок</Button>);
    expect(screen.getByRole("button").className).toContain("bg-primary");

    rerender(<Button variant="destructive">Ок</Button>);
    expect(screen.getByRole("button").className).toContain("bg-destructive");
    expect(screen.getByRole("button").className).not.toContain("bg-primary");
  });
});
