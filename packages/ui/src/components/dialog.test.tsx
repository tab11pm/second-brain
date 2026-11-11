import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./dialog";

afterEach(cleanup);

function Demo() {
  return (
    <Dialog>
      <DialogTrigger>Открыть</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Удалить запись?</DialogTitle>
          <DialogDescription>Действие нельзя отменить.</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}

describe("Dialog", () => {
  it("opens from its trigger and is named by its title", () => {
    render(<Demo />);
    fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
    expect(screen.getByRole("dialog", { name: "Удалить запись?" })).toBeTruthy();
  });

  it("closes on Escape", () => {
    render(<Demo />);
    fireEvent.click(screen.getByRole("button", { name: "Открыть" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
