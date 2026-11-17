import { describe, expect, test } from "vitest";
import { strings } from "./strings";

describe("main strings", () => {
  test("tray and close dialog texts are fixed", () => {
    expect(strings.trayOpen).toBe("Открыть");
    expect(strings.trayQuit).toBe("Выйти");
    expect(strings.closeTitle).toBe("Закрыть окно");
    expect(strings.closeMessage).toBe(
      "Second Brain может работать в фоне: значок в трее, если окружение его показывает. Повторный запуск приложения вернёт окно.",
    );
    expect(strings.closeStay).toBe("Оставаться в фоне");
    expect(strings.closeQuit).toBe("Выходить");
  });
});
