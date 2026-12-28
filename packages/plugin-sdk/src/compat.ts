import semver from "semver";

export const HOST_API_VERSION = "1.2.0";

export type CompatibilityResult =
  | { ok: true }
  | { ok: false; reason: "invalid_range" | "unsupported_major" | "unsatisfied" };

export function checkCompatibility(range: string, host = HOST_API_VERSION): CompatibilityResult {
  // Checked first so ranges like "*" (minVersion 0.0.0) are not reported as another major.
  if (semver.satisfies(host, range)) return { ok: true };
  let min: semver.SemVer | null;
  try {
    min = semver.minVersion(range);
  } catch {
    return { ok: false, reason: "invalid_range" };
  }
  if (min && min.major !== semver.major(host)) return { ok: false, reason: "unsupported_major" };
  return { ok: false, reason: "unsatisfied" };
}
