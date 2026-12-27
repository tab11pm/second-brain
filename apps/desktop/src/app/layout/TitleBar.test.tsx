import { cleanup, fireEvent, render as renderPlain, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Routes, useLocation, useNavigate } from "react-router";
import type { SearchQuery } from "@second-brain/plugin-sdk";
import { appRouteElements } from "../routes";
import { createFakeCore, renderWithApp } from "../testing/fake-core";
import { TitleBar } from "./TitleBar";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

// Shows the current location, so a test can read the URL a submit produced.
function Where() {
  const { pathname, search } = useLocation();
  return <output data-testid="where">{pathname + search}</output>;
}

const render = (route: string, search: (q: SearchQuery) => void = () => {}) =>
  renderWithApp(
    <>
      <Routes>{appRouteElements}</Routes>
      <Where />
    </>,
    {
      route,
      core: createFakeCore({
        search: async (q) => {
          search(q);
          return { items: [], total: 0, cursor: null, hasMore: false };
        },
      }),
    },
  );

// A plain button that navigates to `to`, so a test can change the URL query without submitting the form.
function Jump({ to }: { to: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(to)}>
      Перейти
    </button>
  );
}

const where = () => screen.getByTestId("where").textContent;
const field = () => screen.getByRole("searchbox", { name: "Запрос" }) as HTMLInputElement;

describe("title bar search draft", () => {
  it("text typed elsewhere is still there after opening Поиск without a query", async () => {
    render("/projects");
    fireEvent.change(field(), { target: { value: "xyz" } });
    fireEvent.click(screen.getByRole("link", { name: "Поиск" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Поиск" })).toBeTruthy();
    expect(field().value).toBe("xyz");
  });

  it("a query the URL changes (not by the field) replaces the draft", async () => {
    renderWithApp(
      <>
        <Routes>{appRouteElements}</Routes>
        <Jump to="/search?q=b" />
        <Where />
      </>,
      { route: "/search?q=a" },
    );
    expect(field().value).toBe("a");
    fireEvent.change(field(), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
    await waitFor(() => expect(field().value).toBe("b"));
  });

  it("going from /search?q=a to /search clears the draft", async () => {
    renderWithApp(
      <>
        <Routes>{appRouteElements}</Routes>
        <Jump to="/search" />
        <Where />
      </>,
      { route: "/search?q=a" },
    );
    fireEvent.change(field(), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
    await waitFor(() => expect(field().value).toBe(""));
    expect(where()).toBe("/search");
  });
});

describe("title bar search", () => {
  it("Ctrl+K focuses the field and selects its text", async () => {
    render("/status");
    fireEvent.change(field(), { target: { value: "abc" } });
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(field());
    expect(field().selectionStart).toBe(0);
    expect(field().selectionEnd).toBe(3);
  });

  it("Cmd+K works too", async () => {
    render("/projects");
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(document.activeElement).toBe(field());
  });

  it("submit on /projects goes to /search with the query only", async () => {
    render("/projects");
    fireEvent.change(field(), { target: { value: "abc def" } });
    fireEvent.submit(field().closest("form")!);
    await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(where()).toBe("/search?q=abc+def");
  });

  it("submit on /search keeps the filters and drops the cursor and the open record", async () => {
    render("/search?q=old&kind=card&actuality=all&cursor=c1&id=r1");
    fireEvent.change(field(), { target: { value: "new" } });
    fireEvent.submit(field().closest("form")!);
    await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(where()).toBe("/search?q=new&kind=card&actuality=all");
  });

  it("the field follows the URL query on /search", async () => {
    render("/search?q=from-url");
    expect(field().value).toBe("from-url");
  });

  it("the typed text runs the search, trimmed", async () => {
    const search = vi.fn();
    render("/projects", search);
    fireEvent.change(field(), { target: { value: "  FTS5  " } });
    fireEvent.submit(field().closest("form")!);
    await waitFor(() => expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ text: "FTS5" })));
  });

  it("an empty query is allowed and runs no search", async () => {
    const search = vi.fn();
    render("/projects", search);
    fireEvent.submit(field().closest("form")!);
    await screen.findByRole("heading", { level: 1, name: "Поиск" });
    expect(where()).toBe("/search");
    expect(search).not.toHaveBeenCalled();
  });

  it("without search the bar has no form and needs no router", () => {
    renderPlain(<TitleBar search={false} />);
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.getByText("Second Brain")).toBeTruthy();
  });
});
