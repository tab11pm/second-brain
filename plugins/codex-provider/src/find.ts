import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import { codexError } from "./events";

// Where the CLI may be: the app's PATH is often short (desktop menu), so the usual tool dirs follow it.
export function searchDirs(env: NodeJS.ProcessEnv, home: string): string[] {
  const fromPath = (env.PATH ?? "").split(delimiter).filter((d) => d !== "" && isAbsolute(d));
  return [
    ...fromPath,
    join(home, ".local", "bin"),
    join(home, ".local", "share", "mise", "shims"),
    join(home, ".local", "share", "mise", "command-wrappers", "bin"),
    join(home, ".npm-global", "bin"),
    "/usr/local/bin",
    "/opt/homebrew/bin",
  ];
}

const COMMON_KEYS = [
  "HOME", "USER", "LOGNAME", "CODEX_HOME", "LANG", "LC_ALL", "TMPDIR",
  "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
  "http_proxy", "https_proxy", "all_proxy", "no_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
];
const WINDOWS_KEYS = ["USERPROFILE", "APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP"];

// Whitelist: API keys never reach the child, so the run is billed to the subscription.
export function childEnv(env: NodeJS.ProcessEnv, dirs: string[]): NodeJS.ProcessEnv {
  const keys = process.platform === "win32" ? [...COMMON_KEYS, ...WINDOWS_KEYS] : COMMON_KEYS;
  const out: NodeJS.ProcessEnv = {};
  for (const key of keys) {
    if (env[key] !== undefined) out[key] = env[key];
  }
  out.PATH = dirs.join(delimiter);
  return out;
}

async function isRunnable(file: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    if (!(await stat(file)).isFile()) return false;
    await access(file, platform === "win32" ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// A configured path is used as is or fails: no fallback to a program found elsewhere.
export async function findProgram(o: {
  name: string;
  executablePath?: string;
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
}): Promise<string | null> {
  if (o.executablePath) return (await isRunnable(o.executablePath, o.platform)) ? o.executablePath : null;
  // On Windows only the .exe is looked for: a .cmd file cannot run without a shell.
  const name = o.platform === "win32" ? `${o.name}.exe` : o.name;
  for (const dir of searchDirs(o.env, o.home)) {
    const candidate = join(dir, name);
    if (await isRunnable(candidate, o.platform)) return candidate;
  }
  return null;
}

export async function findCodex(o: {
  executablePath?: string;
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
}): Promise<string> {
  const found = await findProgram({ ...o, name: "codex" });
  if (found === null) throw codexError("codex_not_found");
  return found;
}
