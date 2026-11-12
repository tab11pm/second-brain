import { StrictMode } from "react";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DetailsCard, type DetailsCardProps } from "./details-card";

afterEach(cleanup);

const props: DetailsCardProps = {
  title: "AI-обработка",
  rows: [{ label: "Настроить", value: "Настроить модель", href: "/model" }],
  extraRows: [],
  moreLabel: "Подробнее",
  lessLabel: "Свернуть",
  shownText: "Подробности показаны.",
  hiddenText: "Подробности скрыты.",
};

describe("DetailsCard", () => {
  it("keeps focus on a link when identical props re-render", async () => {
    const { container, rerender } = render(<DetailsCard {...props} />);
    const root = await waitFor(() => {
      const shadow = container.querySelector("[data-sl-react] > div")?.shadowRoot;
      if (!shadow?.querySelector("a")) throw new Error("card not rendered");
      return shadow;
    });
    const link = root.querySelector("a") as HTMLAnchorElement;
    link.focus();
    rerender(<DetailsCard {...props} rows={props.rows.map((r) => ({ ...r }))} />);
    expect(root.activeElement).toBe(link);
  });

  it("fills the rows and tokens again after StrictMode remounts the widget", async () => {
    const { container } = render(
      <StrictMode>
        <DetailsCard {...props} />
      </StrictMode>,
    );
    const root = await waitFor(() => {
      const shadow = container.querySelector("[data-sl-react] > div")?.shadowRoot;
      if (!shadow?.querySelector("a")) throw new Error("card not rendered");
      return shadow;
    });
    expect(root.querySelector("style[data-sb-tokens]")).not.toBeNull();
    expect(root.querySelector("dl.dd-details")?.textContent).toContain("Настроить модель");
    expect(root.textContent).not.toContain("Project");
  });
});
