import { describe, expect, it } from "vitest";
import type { ProjectDto } from "./api";
import { distinguishingLabels } from "./project-labels";

const project = (id: string, displayName: string, canonicalPath: string | null): ProjectDto => ({
  id,
  displayName,
  canonicalPath,
  sources: [],
  selected: false,
  importFrom: null,
  exclusions: [],
  recommendation: null,
  isNew: false,
  sessions: [],
});

describe("distinguishingLabels", () => {
  it("adds the parent folder when same-named projects have different parents", () => {
    const labels = distinguishingLabels([
      project("a", "project", "/home/u/a3f9/project"),
      project("b", "project", "/home/u/b71c/project"),
      project("c", "other", "/home/u/c/other"),
    ]);
    expect(labels.get("a")).toBe("a3f9/project");
    expect(labels.get("b")).toBe("b71c/project");
    expect(labels.has("c")).toBe(false);
  });

  it("climbs only as far as needed when parents repeat", () => {
    const labels = distinguishingLabels([
      project("a", "app", "/x/y/app"),
      project("b", "app", "/z/y/app"),
      project("c", "app", "/x/q/app"),
    ]);
    // y/app is shared by two paths, so those two need a third level; q/app is unique at two.
    expect(labels.get("a")).toBe("x/y/app");
    expect(labels.get("b")).toBe("z/y/app");
    expect(labels.get("c")).toBe("q/app");
  });

  it("matches names case-insensitively and handles backslashes", () => {
    const labels = distinguishingLabels([
      project("a", "Notes", "C:\\work\\one\\notes"),
      project("b", "notes", "C:\\work\\two\\notes"),
    ]);
    expect(labels.get("a")).toBe("one/notes");
    expect(labels.get("b")).toBe("two/notes");
  });

  it("gives no label to one folder known from two sources, and no climbing", () => {
    const labels = distinguishingLabels([
      project("codex", "atlas-api", "/home/u/work/atlas-api"),
      project("claude", "atlas-api", "/home/u/work/atlas-api"),
    ]);
    expect(labels.size).toBe(0);
  });

  it("gives no label to a null path and keeps the full path when nothing tells apart", () => {
    const labels = distinguishingLabels([
      project("a", "p", null),
      project("b", "p", "/a/same/p"),
      project("c", "p", "/b/same/p"),
      project("d", "p", null),
    ]);
    expect(labels.has("a")).toBe(false);
    expect(labels.has("d")).toBe(false);
    expect(labels.get("b")).toBe("a/same/p");
    expect(labels.get("c")).toBe("b/same/p");
  });

  it("falls back to the full path when the trailing parts stay equal", () => {
    const labels = distinguishingLabels([
      project("a", "p", "/x/one/p"),
      project("b", "p", "/y/one/p"),
      project("c", "p", "/one/p"),
    ]);
    expect(labels.get("c")).toBe("one/p");
    expect(labels.get("a")).toBe("x/one/p");
  });

  it("labels 5 000 same-named projects in under 50 ms (best of three, the machine may be busy)", () => {
    const list = Array.from({ length: 5000 }, (_, i) => project(`p${i}`, "project", `/tmp/run-${i % 40}/n${i}/project`));
    const runs = [0, 1, 2].map(() => {
      const started = performance.now();
      const labels = distinguishingLabels(list);
      expect(labels.size).toBe(5000);
      return performance.now() - started;
    });
    expect(Math.min(...runs)).toBeLessThan(50);
  });
});
