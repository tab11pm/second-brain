export interface FsEntry {
  path: string;
  kind: "file" | "dir";
  size: number;
  mtime: string;
}

// Offsets in readText are UTF-16 code units.
export interface ReadonlyFs {
  list(dir: string): Promise<FsEntry[]>;
  stat(path: string): Promise<FsEntry | null>;
  readText(path: string, range?: { start?: number; end?: number }): Promise<string>;
}

export interface PluginContext {
  pluginId: string;
  fs: ReadonlyFs;
  fetch: typeof fetch;
  now(): Date;
  logger: {
    info(msg: string, f?: object): void;
    warn(msg: string, f?: object): void;
    error(msg: string, f?: object): void;
  };
  storage: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown, schemaVersion: number): Promise<void>;
  };
}
