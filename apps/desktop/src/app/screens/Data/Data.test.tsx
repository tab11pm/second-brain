import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Routes } from "react-router";
import { SbError, type CoreClient, type FileDto } from "@second-brain/plugin-sdk";
import { appRouteElements } from "../../routes";
import { createFakeCore, renderWithApp } from "../../testing/fake-core";
import { Data } from "./Data";

const SAFETY: FileDto = { filename: "safety.json", mime: "application/json", content: "{}" };
const BACKUP = '{"format":"second-brain-backup","schemaVersion":1}';

beforeEach(() => {
  // jsdom has no object URLs and no navigation: the download is observed, not performed.
  URL.createObjectURL = vi.fn(() => "blob:demo");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const pick = (content: string) =>
  fireEvent.change(screen.getByLabelText("Восстановить из файла"), {
    target: { files: [new File([content], "backup.json", { type: "application/json" })] },
  });

describe("data screen", () => {
  it("restore requires confirmation", async () => {
    const restoreBackup = vi.fn<CoreClient["restoreBackup"]>(async () => ({
      safetyBackup: SAFETY,
      missingPlugins: ["ghost-plugin"],
    }));
    renderWithApp(<Data />, { core: createFakeCore({ restoreBackup }) });

    pick(BACKUP);
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(screen.getByText("Заменить текущие данные?")).toBeTruthy();
    expect(restoreBackup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(restoreBackup).not.toHaveBeenCalled();

    pick(BACKUP);
    fireEvent.click(await screen.findByRole("button", { name: "Заменить данные" }));
    await waitFor(() => expect(restoreBackup).toHaveBeenCalledWith(BACKUP));
    expect(await screen.findByText("Плагины не найдены: ghost-plugin")).toBeTruthy();
    expect(screen.getByText(/Очередь на паузе/)).toBeTruthy();
    // The safety backup of the replaced state is saved, not just reported.
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("invalid backup shows error and keeps data", async () => {
    const restoreBackup = vi.fn<CoreClient["restoreBackup"]>(async () => {
      throw new SbError({ code: "backup_invalid", message: "bad file", retryable: false });
    });
    renderWithApp(<Data />, { core: createFakeCore({ restoreBackup }) });

    pick("не json");
    fireEvent.click(await screen.findByRole("button", { name: "Заменить данные" }));
    expect(await screen.findByText("Файл резервной копии повреждён.")).toBeTruthy();
    expect(screen.getByText("Текущие данные не изменены.")).toBeTruthy();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("without a simulator there is no demo reset", () => {
    renderWithApp(<Data />, { simulator: null });
    expect(screen.queryByText("Демо-данные")).toBeNull();
    expect(screen.queryByRole("button", { name: "Сбросить демо" })).toBeNull();
  });

  it("reset requires confirmation and returns to welcome", async () => {
    // The real reset clears every sb-* key, including the onboarding flag.
    const resetDemo = vi.fn(async () => {
      localStorage.removeItem("sb-onboarded");
    });
    renderWithApp(<Routes>{appRouteElements}</Routes>, { route: "/data", simulator: { resetDemo } });

    const main = within(await screen.findByRole("main"));
    fireEvent.click(main.getByRole("button", { name: "Сбросить демо" }));
    expect(await screen.findByRole("alertdialog")).toBeTruthy();
    expect(resetDemo).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Сбросить" }));
    await waitFor(() => expect(resetDemo).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("heading", { level: 1, name: "Какие проекты запомнить?" })).toBeTruthy();
  });
});
