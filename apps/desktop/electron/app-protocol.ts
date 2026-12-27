import { createHash } from "node:crypto";
import { extname, join, resolve, sep } from "node:path";

// Design §5 policy. The style hashes admit the <style> elements that sonner and the vendored SL widget insert at
// runtime; the text is fixed per build, so a changed text needs its hash here again (the CSP e2e walk fails then).
export const CSP =
  "default-src 'none'; script-src 'self' sb-plugin:; " +
  "style-src 'self' sb-plugin: " +
  // Radix Checkbox's hidden form input uses one fixed inline style for form event bubbling.
  "'unsafe-hashes' 'sha256-nzTgYzXYDNe6BAHiiI7NNlfK8n/auuOAhh2t92YvuXo=' " +
  // sonner 2.0.8 __insertCSS appends an empty <style> before adding its text (sha-256 of "").
  "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=' " +
  // sonner 2.0.8 __insertCSS: the toaster stylesheet, appended to document head.
  "'sha256-StEaX+se6YS7pqjzrzMIA0KaX9zF/8zAhvQXZAe5epY=' " +
  // SL matte-details-display (react-controller.mjs): the shadow-root <style> of DetailsCard.
  "'sha256-iHdd5IKzELBxCBD7tit8x9hxlrpIYsFuc6gozjZ6I5E=' " +
  // SL react-font (react-font.mjs retainFont): the @font-face in document head; the font URL is the built asset.
  "'sha256-9b3aP2YwHECjniQDFy6dwC2KojI3TYD4Q7A97Mdm/0Q=' " +
  // packages/ui DetailsCard: the data-sb-tokens <style> in the shadow root (constant text).
  "'sha256-PSgZm8eWopZR1mbP148WWBWFngdBSEFpVIev6sMdbNA=' ; " +
  "img-src 'self' sb-plugin:; font-src 'self' sb-plugin:; " +
  "connect-src 'self' sb-plugin:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webp": "image/webp",
  ".wav": "audio/wav",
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
  return appResponseHeaders(file);
}

export function appResponseHeaders(file: string, content?: Uint8Array): Record<string, string> {
  const csp = content ? withImportMapHash(content) : CSP;
  return {
    "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  };
}

function withImportMapHash(content: Uint8Array): string {
  const html = Buffer.from(content).toString("utf8");
  const source = /<script\s+type="importmap">([\s\S]*?)<\/script>/i.exec(html)?.[1];
  if (!source) return CSP;
  const hash = createHash("sha256").update(source).digest("base64");
  return CSP.replace("script-src 'self' sb-plugin:;", `script-src 'self' sb-plugin: 'sha256-${hash}';`);
}

export function resolvePluginPath(pluginsRoot: string, url: string): string | null {
  const match = /^sb-plugin:\/\/([^/?#]*)([^?#]*)/i.exec(url);
  const pluginId = match?.[1];
  if (!pluginId || /%(?:2f|5c)/i.test(match?.[2] ?? "") || !/^[a-z0-9][a-z0-9.-]{1,63}$/.test(pluginId)) return null;
  let pathname: string;
  try { pathname = decodeURIComponent(match[2] ?? ""); } catch { return null; }
  if (!pathname.startsWith("/")) return null;
  const parts = pathname.slice(1).split("/");
  if (parts.some((part) => part === "" || part === "." || part === ".." || /[\\\0]/.test(part))) return null;
  const root = resolve(pluginsRoot, pluginId);
  const file = join(root, ...parts);
  if (!file.startsWith(root + sep)) return null;
  return file;
}
