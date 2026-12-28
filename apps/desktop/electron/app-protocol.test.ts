import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { appHeaders, appResponseHeaders, CSP, resolveAppPath, resolvePluginPath } from "./app-protocol";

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
    ["ui_tap.wav", "audio/wav"],
  ])("Content-Type for %s", (file, type) => {
    expect(appHeaders(join(root, file))["Content-Type"]).toBe(type);
  });

  test("the CSP is the design policy; styles are admitted by hash only", () => {
    const styleSrc = (/style-src ([^;]*);/.exec(CSP)?.[1] ?? "").trim();
    expect(styleSrc).toMatch(/^'self' sb-plugin: 'unsafe-hashes'( 'sha256-[^']+'){6}$/);
    expect(styleSrc).toContain("'sha256-nzTgYzXYDNe6BAHiiI7NNlfK8n/auuOAhh2t92YvuXo='");
    expect(CSP).not.toContain("unsafe-inline");
    expect(CSP).toContain("script-src 'self' sb-plugin:");
    expect(CSP).toContain("img-src 'self' sb-plugin:; font-src 'self' sb-plugin:; connect-src 'self' sb-plugin:");
  });

  test("authorizes only the exact inline import map by hash", () => {
    const map = '{"imports":{"react":"/shared/react.js"}}';
    const headers = appResponseHeaders(join(root, "index.html"), Buffer.from(`<script type="importmap">${map}</script>`));
    const hash = createHash("sha256").update(map).digest("base64");
    expect(headers["Content-Security-Policy"]).toContain(`'sha256-${hash}'`);
    expect(headers["Content-Security-Policy"]).not.toContain("unsafe-inline");
  });
});

describe("resolvePluginPath", () => {
  test("resolves safe plugin files under the plugin id", () => {
    expect(resolvePluginPath(join(root, "plugins"), "sb-plugin://good-plugin/index.js")).toBe(join(root, "plugins", "good-plugin", "index.js"));
  });

  test.each([
    "sb-plugin://../index.js",
    "sb-plugin://bad_id/index.js",
    "sb-plugin://good-plugin/%2e%2e/secret.js",
    "sb-plugin://good-plugin/a%2fb.js",
    "sb-plugin://good-plugin/a%5cb.js",
    "sb-plugin://good-plugin/%00.js",
    "sb-plugin://good-plugin//index.js",
    "sb-plugin://good-plugin/./index.js",
  ])("rejects unsafe plugin URL %s", (url) => {
    expect(resolvePluginPath(join(root, "plugins"), url)).toBeNull();
  });
});
