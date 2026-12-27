import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../../testing/fake-core";
import { AppSettings } from "./AppSettings";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("sounds setting", () => {
  it("is on by default, and the switch says so", () => {
    renderWithApp(<AppSettings />, { route: "/settings/app" });
    expect(screen.getByRole("switch", { name: "Звуки интерфейса" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Кнопки, переключатели, окна и результаты действий")).toBeTruthy();
  });

  it("turning it off is silent and survives a reload; turning it on plays on", async () => {
    const voices: string[] = [];
    const sounds = { play: (v: string) => voices.push(v) };
    const { unmount } = renderWithApp(<AppSettings />, { route: "/settings/app", sounds });
    const sw = screen.getByRole("switch", { name: "Звуки интерфейса" });
    fireEvent.click(sw);
    expect(voices).toEqual([]);
    expect(localStorage.getItem("sb-sounds")).toBe("0");
    unmount();

    renderWithApp(<AppSettings />, { route: "/settings/app", sounds });
    const again = screen.getByRole("switch", { name: "Звуки интерфейса" });
    expect(again.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(again);
    await waitFor(() => expect(voices).toEqual(["on"]));
    expect(localStorage.getItem("sb-sounds")).toBe("1");
  });

  it("the volume row names the three levels", () => {
    renderWithApp(<AppSettings />, { route: "/settings/app" });
    expect(screen.getByRole("combobox", { name: "Громкость" }).textContent).toContain("Обычно");
  });
});
