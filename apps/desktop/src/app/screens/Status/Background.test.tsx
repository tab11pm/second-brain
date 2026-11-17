import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeShell, renderWithApp } from "../../testing/fake-core";
import { Background } from "./Background";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("background choice", () => {
  it("shows the saved choice and saves a new one", async () => {
    const setCloseAction = vi.fn(async () => {});
    const shell = createFakeShell({ shell: { getCloseAction: async () => "background", setCloseAction } });
    renderWithApp(<Background />, { shell });
    const choice = await screen.findByRole("combobox", { name: "Фоновая работа" });
    expect(await screen.findByText("Оставаться в фоне")).toBeTruthy();

    fireEvent.pointerDown(choice, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("option", { name: "Выходить" }));
    await waitFor(() => expect(setCloseAction).toHaveBeenCalledWith("quit"));
  });

  it("asks the user when nothing is saved yet", async () => {
    renderWithApp(<Background />, { shell: createFakeShell() });
    expect(await screen.findByText("Спросим при первом закрытии окна.")).toBeTruthy();
  });

  it("renders nothing without a shell", () => {
    renderWithApp(<Background />);
    expect(screen.queryByText("Фоновая работа")).toBeNull();
  });
});
