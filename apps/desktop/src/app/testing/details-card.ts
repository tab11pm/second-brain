import { waitFor, within } from "@testing-library/react";

// DetailsCard is a vendored widget in an open shadow root, which screen queries do not pierce.
// Resolves the card whose title is `title`; the title is set on its region only after the rows are filled.
export async function detailsCard(title: string): Promise<HTMLElement> {
  let found: HTMLElement | undefined;
  await waitFor(() => {
    for (const host of document.querySelectorAll("[data-sl-react] > div")) {
      const section = host.shadowRoot?.querySelector(`section[aria-label="${title}"]`);
      if (section) found = section as HTMLElement;
    }
    if (!found) throw new Error(`card "${title}" not rendered`);
  });
  return found!;
}

// The value shown next to a row label inside one card.
export function detailValue(card: HTMLElement, label: string): string | undefined {
  return within(card).queryByText(label)?.nextElementSibling?.textContent ?? undefined;
}
