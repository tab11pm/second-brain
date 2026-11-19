import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostState } from "@second-brain/core-host/bridge";
import { createFakeShell, renderWithApp } from "../testing/fake-core";
import { HostStopped } from "./HostStopped";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("host stopped dialog", () => {
  it("opens on stopped with restart focused, and restart calls restartHost", async () => {
    let emit: (s: HostState) => void = () => {};
    const restartHost = vi.fn(async () => {});
    const shell = createFakeShell({
      core: {
        onHostState: (cb) => {
          emit = cb;
          return () => {};
        },
        restartHost,
      },
    });
    renderWithApp(<HostStopped />, { shell });
    expect(screen.queryByRole("alertdialog")).toBeNull();

    act(() => emit({ state: "stopped", code: 1 }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Код выхода: 1. Несохранённые данные в памяти потеряны.")).toBeTruthy();
    const restart = screen.getByRole("button", { name: "Перезапустить" });
    expect(document.activeElement).toBe(restart);

    fireEvent.click(restart);
    expect(restartHost).toHaveBeenCalledTimes(1);
  });

  it("refetches every query when the host comes back after a stop", () => {
    let emit: (s: HostState) => void = () => {};
    const shell = createFakeShell({
      core: {
        onHostState: (cb) => {
          emit = cb;
          return () => {};
        },
      },
    });
    const invalidate = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    renderWithApp(<HostStopped />, { shell });

    act(() => emit({ state: "running" }));
    expect(invalidate).not.toHaveBeenCalled();

    act(() => emit({ state: "stopped", code: 1 }));
    act(() => emit({ state: "running" }));
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith();
  });

  it("renders nothing without a shell", () => {
    renderWithApp(<HostStopped />);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
