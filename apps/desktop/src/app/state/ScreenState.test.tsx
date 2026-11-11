import { cleanup, render } from "@testing-library/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { ScreenState } from "./ScreenState";

afterEach(cleanup);

const ready = (p: Partial<UseQueryResult<unknown>> = {}) =>
  ({ isPending: false, isError: false, ...p }) as UseQueryResult<unknown>;

describe("ScreenState", () => {
  it("ScreenState shows distinct texts for no_data/no_selected_projects/no_matches/source_unavailable", () => {
    const kinds = ["no_data", "no_selected_projects", "no_matches", "source_unavailable"] as const;
    const texts = kinds.map((kind) => {
      const { container, unmount } = render(
        <ScreenState query={ready()} empty={{ when: true, kind }}>
          <p>content</p>
        </ScreenState>,
      );
      const text = container.textContent ?? "";
      unmount();
      return text;
    });
    expect(new Set(texts).size).toBe(kinds.length);
    expect(texts[0]).toContain("Данных пока нет");
    expect(texts[1]).toContain("Не выбрано ни одного проекта");
    expect(texts[2]).toContain("Совпадений не найдено");
    expect(texts[3]).toContain("Источник недоступен");
  });
});
