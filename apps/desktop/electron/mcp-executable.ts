import { isAbsolute, relative, resolve } from "node:path";

export function getMcpExecutablePath(options: {
  packaged: boolean;
  executablePath: string;
  appImagePath?: string;
  appDir?: string;
}): string {
  if (!options.packaged || !options.appImagePath || !options.appDir || !isAbsolute(options.appImagePath) || !isAbsolute(options.appDir)) {
    return options.executablePath;
  }
  const inside = relative(resolve(options.appDir), resolve(options.executablePath));
  return inside !== ".." && !inside.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(inside)
    ? options.appImagePath
    : options.executablePath;
}
