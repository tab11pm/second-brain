import { expect, test } from "vitest";
import { parseManifest } from "./manifest";

const valid = {
  id: "example.plugin",
  name: "Example",
  version: "1.2.3",
  apiVersionRange: "^1.0.0",
  description: "Demo plugin",
  author: "Demo Author",
  license: "MIT",
  capabilities: ["connector"],
  entries: { backend: "./dist/index.js" },
};

test("valid manifest parses", () => {
  expect(parseManifest(valid).ok).toBe(true);
});

test("missing field is reported by name", () => {
  const missing: Record<string, unknown> = { ...valid };
  delete missing.license;
  const r = parseManifest(missing);
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.issues.some((i) => i.includes("license"))).toBe(true);
});

test("bad id, bad semver and empty capabilities rejected", () => {
  expect(parseManifest({ ...valid, id: "Bad Id" }).ok).toBe(false);
  expect(parseManifest({ ...valid, version: "1.0" }).ok).toBe(false);
  expect(parseManifest({ ...valid, capabilities: [] }).ok).toBe(false);
});
