import { extname, join, resolve, sep } from "node:path";

// Design §5 policy. Hashes for the vendored <style> tags are added in S2-1 task 7.
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; " +
  "connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

// The raw string is checked, not new URL(): WHATWG URL folds "/../" and "%2e%2e" away before we see them.
export function resolveAppPath(rootDir: string, url: string): string | null {
  const m = /^app:\/\/([^/?#]*)([^?#]*)/i.exec(url);
  if (!m || m[1] !== "host") return null;
  let p: string;
  try {
    p = decodeURIComponent(m[2] ?? "");
  } catch {
    return null;
  }
  if (p === "" || p === "/") p = "/index.html";
  if (!p.startsWith("/")) return null;
  const parts = p.slice(1).split("/");
  if (parts.some((s) => s === "" || s === "." || s === ".." || /[\\\0]/.test(s))) return null;

  const root = resolve(rootDir);
  const file = join(root, ...parts);
  if (!file.startsWith(root + sep)) return null;
  // Extensionless paths are client-side routes.
  return extname(file) ? file : join(root, "index.html");
}

export function appHeaders(file: string): Record<string, string> {
  return {
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  };
}
