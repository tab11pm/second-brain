// The one permission the app grants: writing to the clipboard from its own page (the MCP config copy button).
// Everything else stays denied, clipboard reads included.
export const GRANTED_PERMISSION = "clipboard-sanitized-write";
export const OWN_ORIGIN = "app://host";

export interface PermissionAsk {
  permission: string;
  // The page's origin as a URL gives it (see originOf); "" when unknown.
  origin: string;
  isMainFrame: boolean;
}

export function grantsPermission(ask: PermissionAsk): boolean {
  return ask.permission === GRANTED_PERMISSION && ask.isMainFrame && ask.origin === OWN_ORIGIN;
}

// protocol + host: for a custom scheme such as app:, URL.origin is "null", so it is built by hand.
export function originOf(url: string | undefined): string {
  try {
    const u = new URL(url ?? "");
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}
