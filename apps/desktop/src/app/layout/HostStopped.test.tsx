import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HostState } from "@second-brain/core-host/bridge";
import { createFakeShell, renderWithApp } from "../testing/fake-core";
import { HostStopped } from "./HostStopped";
import { SoundEvents } from "../sounds/SoundEvents";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("host stopped dialog", () => {
  it("the core stopped dialog sounds error, not open", async () => {
    let emit: (s: HostState) => void = () => {};
    const voices: string[] = [];
    const shell = createFakeShell({
      core: {
        onHostState: (cb) => {
          emit = cb;
          return () => {};
        },
      },
    });
    renderWithApp(
      <>
        <SoundEvents />
        <HostStopped />
      </>,
      { shell, sounds: { play: (v) => voices.push(v) } },
    );
    act(() => emit({ state: "stopped", code: 1 }));
    await screen.findByRole("alertdialog");
    await waitFor(() => expect(voices).toEqual(["error"]));
  });

  it("offers a safe restart after a crash", async () => {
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
    expect(screen.getByText("Ядро завершилось с кодом 1. Перезапустите ядро, чтобы продолжить работу.")).toBeTruthy();
    const restart = screen.getByRole("button", { name: "Перезапустить без сторонних плагинов" });
    expect(document.activeElement).toBe(restart);

    fireEvent.click(restart);
    expect(restartHost).toHaveBeenCalledWith("safe");
  });

  it("shows a way back to normal mode after a safe restart", async () => {
    let emit: (s: HostState) => void = () => {};
    const restartHost = vi.fn(async () => {});
    const shell = createFakeShell({ core: { onHostState: (cb) => { emit = cb; return () => {}; }, restartHost } });
    renderWithApp(<HostStopped />, { shell });

    act(() => emit({ state: "running", safeMode: true }));
    fireEvent.click(screen.getByRole("button", { name: "Вернуться к обычному режиму" }));
    expect(restartHost).toHaveBeenCalledWith("normal");
  });

  it("shows database recovery details without offering a restart", async () => {
    let emit: (s: HostState) => void = () => {};
    const shell = createFakeShell({ core: { onHostState: (cb) => { emit = cb; return () => {}; } } });
    renderWithApp(<HostStopped />, { shell });

    act(() => emit({ state: "stopped", code: 1, database: { code: "db_corrupt", path: "/profile/data/second-brain.db" } }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText(/Файл базы повреждён/)).toBeTruthy();
    expect(screen.getByText("Файл базы: /profile/data/second-brain.db")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Перезапустить" })).toBeNull();
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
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
