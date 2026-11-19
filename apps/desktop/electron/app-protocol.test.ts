import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { appHeaders, CSP, resolveAppPath } from "./app-protocol";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sb-app-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("resolveAppPath", () => {
  test("serves index for the root and for extensionless routes", () => {
    expect(resolveAppPath(root, "app://host/index.html")).toBe(join(root, "index.html"));
    expect(resolveAppPath(root, "app://host/")).toBe(join(root, "index.html"));
    expect(resolveAppPath(root, "app://host/search/deep")).toBe(join(root, "index.html"));
  });

  test("serves files with an extension from the root", () => {
    expect(resolveAppPath(root, "app://host/assets/a.js")).toBe(join(root, "assets", "a.js"));
  });

  test("ignores query and hash", () => {
    expect(resolveAppPath(root, "app://host/assets/a.js?v=1#x")).toBe(join(root, "assets", "a.js"));
  });

  test.each([
    "app://evil/index.html",
    "app://host/../x",
    "app://host/%2e%2e/x",
    "app://host/%2e%2e%2fx",
    "app://host/%2F..%2Fx",
    "app://host/a%5Cb",
    "app://host/%00",
    "app://host//etc/passwd",
    "app://host/a//b.js",
    "app://host/./a.js",
  ])("rejects %s", (url) => {
    expect(resolveAppPath(root, url)).toBeNull();
  });
});

describe("appHeaders", () => {
  test("carries the CSP and hardening headers", () => {
    const h = appHeaders(join(root, "a.js"));
    expect(h["Content-Security-Policy"]).toBe(CSP);
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Cache-Control"]).toBe("no-store");
  });

  test.each([
    ["a.html", "text/html; charset=utf-8"],
    ["a.js", "text/javascript; charset=utf-8"],
    ["a.css", "text/css; charset=utf-8"],
    ["a.woff2", "font/woff2"],
    ["a.svg", "image/svg+xml"],
  ])("Content-Type for %s", (file, type) => {
    expect(appHeaders(join(root, file))["Content-Type"]).toBe(type);
  });

  test("the CSP is the design policy; styles are admitted by hash only", () => {
    const styleSrc = (/style-src ([^;]*);/.exec(CSP)?.[1] ?? "").trim();
    expect(styleSrc).toMatch(/^'self'( 'sha256-[^']+'){5}$/);
    expect(CSP).not.toContain("unsafe-inline");
    expect(CSP).toContain("script-src 'self'; style-src");
    expect(CSP).toContain("img-src 'self'; font-src 'self'; connect-src 'none'");
  });
});
