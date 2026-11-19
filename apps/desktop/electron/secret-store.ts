import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Subset of Electron's safeStorage; kept structural so this module does not import `electron`.
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(s: string): Buffer;
  decryptString(b: Buffer): string;
}

const FILE = "provider-key.bin";

// Chromium picks basic_text for desktops it does not know; KDE keeps its own kwallet choice.
export function passwordStoreSwitch(
  platform: NodeJS.Platform,
  desktop: string | undefined,
  hasSwitch: boolean,
): string | null {
  if (platform !== "linux" || hasSwitch) return null;
  const kde = (desktop ?? "").split(":").some((d) => d.toLowerCase() === "kde");
  return kde ? null : "gnome-libsecret";
}

export function createSecretStore(o: {
  dir: string;
  safe: SafeStorageLike;
  platform: NodeJS.Platform;
  log: (line: string) => void;
}): { storage: "system" | "memory"; read(): string | null; write(v: string | null): void } {
  // Allowlist, not denylist: basic_text is a Chromium password, and "unknown" or future values are not trusted.
  const linuxKeyring = ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"];
  const available = o.safe.isEncryptionAvailable();
  const backend = o.safe.getSelectedStorageBackend?.();
  const system = available && (o.platform !== "linux" || linuxKeyring.includes(backend ?? ""));
  const storage = system ? "system" : "memory";
  o.log(`key storage: ${storage} (available=${available}, backend=${backend ?? "n/a"})`);
  const file = join(o.dir, FILE);

  return {
    storage,
    read() {
      if (!system) return null;
      try {
        const key = o.safe.decryptString(readFileSync(file));
        o.log("provider key: loaded");
        return key;
      } catch (e) {
        // A missing file is normal; anything else (changed keyring, damaged file) means no key.
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
          o.log("provider key: none");
          return null;
        }
        const err = e as { code?: string; message?: string };
        o.log(`provider key: read failed (${err.code ?? "unknown"}: ${err.message ?? ""})`);
        return null;
      }
    },
    write(v) {
      if (!system) return;
      if (v === null) {
        rmSync(file, { force: true });
        return;
      }
      mkdirSync(o.dir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, o.safe.encryptString(v), { mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}
