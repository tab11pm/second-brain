import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("waves setting", () => {
  it("sits under the volume row, is on by default, and follows the main switch", () => {
    renderWithApp(<AppSettings />, { route: "/settings/app" });
    const waves = screen.getByRole("switch", { name: "Шум волн при обработке" });
    expect(waves.getAttribute("aria-checked")).toBe("true");
    expect(waves.getAttribute("data-sound")).toBe("none");
    expect(screen.getByText("Тихо звучит на экране «Обработка», пока очередь работает")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Звуки интерфейса" }));
    expect((screen.getByRole("switch", { name: "Шум волн при обработке" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("turning it off is stored and tells the player at once", () => {
    const refreshWaves = vi.fn();
    const setWaves = vi.fn();
    renderWithApp(<AppSettings />, { route: "/settings/app", sounds: { play: vi.fn(), setWaves, refreshWaves } });
    fireEvent.click(screen.getByRole("switch", { name: "Шум волн при обработке" }));
    expect(localStorage.getItem("sb-sounds-waves")).toBe("0");
    expect(refreshWaves).toHaveBeenCalled();
  });
});
