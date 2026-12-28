import { describe, expect, it } from "vitest";
import { grantsPermission, originOf, OWN_ORIGIN } from "./permissions";

const own = { permission: "clipboard-sanitized-write", origin: OWN_ORIGIN, isMainFrame: true };

describe("grantsPermission", () => {
  it("grants clipboard writes from the app's own main frame", () => {
    expect(grantsPermission(own)).toBe(true);
  });

  it("denies a foreign origin", () => {
    expect(grantsPermission({ ...own, origin: "https://example.com" })).toBe(false);
    expect(grantsPermission({ ...own, origin: "" })).toBe(false);
  });

  it("denies a sub-frame of the app", () => {
    expect(grantsPermission({ ...own, isMainFrame: false })).toBe(false);
  });

  it("denies clipboard reads", () => {
    expect(grantsPermission({ ...own, permission: "clipboard-read" })).toBe(false);
    expect(grantsPermission({ ...own, permission: "deprecated-sync-clipboard-read" })).toBe(false);
  });

  it("denies media, notifications and every other permission", () => {
    for (const permission of ["media", "notifications", "geolocation", "display-capture", "fileSystem"]) {
      expect(grantsPermission({ ...own, permission })).toBe(false);
    }
  });
});

describe("originOf", () => {
  it("gives the app origin for its pages, with or without a path", () => {
    expect(originOf("app://host/index.html")).toBe(OWN_ORIGIN);
    expect(originOf("app://host/")).toBe(OWN_ORIGIN);
    expect(originOf("app://host")).toBe(OWN_ORIGIN);
  });

  it("gives the origin of web pages and nothing for a bad or missing URL", () => {
    expect(originOf("https://example.com/a?b=1")).toBe("https://example.com");
    expect(originOf("not a url")).toBe("");
    expect(originOf(undefined)).toBe("");
  });
});
