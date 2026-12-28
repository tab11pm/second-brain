// Whole-segment prefixes of system temporary folders (POSIX), compared in lower case.
const TEMP_PREFIXES = ["/tmp", "/var/tmp", "/private/tmp", "/var/folders", "/private/var/folders", "/dev/shm"];

// A project inside a system temporary folder, Windows or POSIX. Whole segments only: /tmpfoo and /home/u/tmp do not count.
export function isTemporaryPath(path: string | null): boolean {
  if (path === null) return false;
  const p = path.replace(/\\/g, "/").toLowerCase();
  if (TEMP_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`))) return true;
  return /\/appdata\/local\/temp(\/|$)/.test(p) || /^[a-z]:\/windows\/temp(\/|$)/.test(p);
}
