import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createSecretStore, passwordStoreSwitch, type SafeStorageLike } from "./secret-store";

// Reversible XOR stands in for safeStorage, so tests can check that the file holds no plaintext.
const xor = (b: Uint8Array) => Buffer.from([...b].map((x) => x ^ 0x5a));
function fakeSafe(over: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString: (s) => xor(Buffer.from(s)),
    decryptString: (b) => xor(b).toString(),
    ...over,
  };
}

describe("secret store (linux keyring allowlist)", () => {
  test.each(["gnome_libsecret", "kwallet5"])("keyring backend %s is system", (backend) => {
    const safe = fakeSafe({ getSelectedStorageBackend: () => backend });
    expect(createSecretStore({ dir, safe, platform: "linux", log: vi.fn() }).storage).toBe("system");
  });
});

describe("password store switch (linux desktops)", () => {
  test.each(["ShojiWM", "Hyprland", "ubuntu:GNOME", "", undefined])(
    "desktop %j gets libsecret",
    (desktop) => {
      expect(passwordStoreSwitch("linux", desktop, false)).toBe("gnome-libsecret");
    },
  );
  test.each(["KDE", "kde", "ubuntu:KDE"])("desktop %s keeps Chromium's choice", (desktop) => {
    expect(passwordStoreSwitch("linux", desktop, false)).toBeNull();
  });
  test("an explicit password-store switch is kept", () => {
    expect(passwordStoreSwitch("linux", "ShojiWM", true)).toBeNull();
  });
  test.each(["darwin", "win32"] as const)("platform %s gets no switch", (platform) => {
    expect(passwordStoreSwitch(platform, "ShojiWM", false)).toBeNull();
  });
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sb-key-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("secret store (system)", () => {
  test("writes an encrypted 0600 file, reads it back, removes it on null", () => {
    const store = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: vi.fn() });
    expect(store.storage).toBe("system");

    store.write("sk-test-42");
    const file = join(dir, "provider-key.bin");
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file).includes("sk-test-42")).toBe(false);

    const again = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: vi.fn() });
    expect(again.read()).toBe("sk-test-42");

    store.write(null);
    expect(existsSync(file)).toBe(false);
    expect(() => store.write(null)).not.toThrow();
  });

  test("decrypt failure reads as null, logs only the code, never the content", () => {
    const seed = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: vi.fn() });
    seed.write("sk-test-42");
    const log = vi.fn();
    const broken = fakeSafe({
      decryptString: () => {
        throw Object.assign(new Error("bad ciphertext"), { code: "E_DECRYPT" });
      },
    });
    const store = createSecretStore({ dir, safe: broken, platform: "linux", log });

    expect(store.read()).toBeNull();
    const lines = log.mock.calls.map((c) => String(c[0])).join("\n");
    expect(lines).toContain("provider key: read failed (E_DECRYPT: bad ciphertext)");
    expect(lines).not.toContain("sk-test-42");
  });
  test("logs the storage decision once, with its inputs", () => {
    const log = vi.fn();
    createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("key storage: system (available=true, backend=gnome_libsecret)");
  });
  test("logs loaded on success and none on a missing file, never the secret", () => {
    const none = vi.fn();
    const empty = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: none });
    expect(empty.read()).toBeNull();
    expect(none).toHaveBeenCalledWith("provider key: none");
    empty.write("sk-test-42");
    const loaded = vi.fn();
    const store = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: loaded });
    expect(store.read()).toBe("sk-test-42");
    expect(loaded).toHaveBeenCalledWith("provider key: loaded");
    const lines = loaded.mock.calls.map((c) => String(c[0])).join("\n");
    expect(lines).not.toContain("sk-test-42");
  });
});

describe("secret store (memory)", () => {
  test("logs the memory decision with its backend", () => {
    const log = vi.fn();
    const safe = fakeSafe({ getSelectedStorageBackend: () => "basic_text" });
    createSecretStore({ dir, safe, platform: "linux", log });
    expect(log).toHaveBeenCalledWith("key storage: memory (available=true, backend=basic_text)");
  });
  test("basic_text on linux stays in memory and creates no file", () => {
    const safe = fakeSafe({ getSelectedStorageBackend: () => "basic_text" });
    const store = createSecretStore({ dir, safe, platform: "linux", log: vi.fn() });
    expect(store.storage).toBe("memory");
    store.write("sk-test-42");
    expect(existsSync(join(dir, "provider-key.bin"))).toBe(false);
  });

  test.each(["unknown", "basic_text", "something_new"])("linux backend %s is memory", (backend) => {
    const safe = fakeSafe({ getSelectedStorageBackend: () => backend });
    expect(createSecretStore({ dir, safe, platform: "linux", log: vi.fn() }).storage).toBe("memory");
  });

  test("linux without getSelectedStorageBackend is memory", () => {
    const safe = fakeSafe({ getSelectedStorageBackend: undefined });
    expect(createSecretStore({ dir, safe, platform: "linux", log: vi.fn() }).storage).toBe("memory");
  });

  test("encryption unavailable means memory", () => {
    const safe = fakeSafe({ isEncryptionAvailable: () => false });
    expect(createSecretStore({ dir, safe, platform: "darwin", log: vi.fn() }).storage).toBe("memory");
  });

  test("never touches an existing file on disk", () => {
    const seed = createSecretStore({ dir, safe: fakeSafe(), platform: "linux", log: vi.fn() });
    seed.write("sk-test-42");
    const file = join(dir, "provider-key.bin");
    const before = readFileSync(file);

    const store = createSecretStore({
      dir,
      safe: fakeSafe({ isEncryptionAvailable: () => false }),
      platform: "linux",
      log: vi.fn(),
    });
    expect(store.read()).toBeNull();
    store.write("other");
    store.write(null);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  test("the file written by a previous session is not read", () => {
    writeFileSync(join(dir, "provider-key.bin"), "junk");
    const store = createSecretStore({
      dir,
      safe: fakeSafe({ getSelectedStorageBackend: () => "basic_text" }),
      platform: "linux",
      log: vi.fn(),
    });
    expect(store.read()).toBeNull();
  });
});
