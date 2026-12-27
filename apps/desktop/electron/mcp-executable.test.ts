import { describe, expect, it } from "vitest";
import { getMcpExecutablePath } from "./mcp-executable";

describe("MCP executable config", () => {
  it("uses the stable AppImage only when the running executable came from that mount", () => {
    expect(getMcpExecutablePath({
      packaged: true,
      executablePath: "/tmp/.mount-second-brain/second-brain",
      appImagePath: "/home/user/Downloads/second-brain.AppImage",
      appDir: "/tmp/.mount-second-brain",
    })).toBe("/home/user/Downloads/second-brain.AppImage");
  });

  it("does not inherit an unrelated parent APPIMAGE path", () => {
    expect(getMcpExecutablePath({
      packaged: true,
      executablePath: "/opt/second-brain/second-brain",
      appImagePath: "/home/user/other.AppImage",
      appDir: "/tmp/.mount-other-app",
    })).toBe("/opt/second-brain/second-brain");
  });

  it("keeps development and non-AppImage package paths unchanged", () => {
    expect(getMcpExecutablePath({ packaged: false, executablePath: "/repo/electron", appImagePath: "/repo/a.AppImage", appDir: "/repo" })).toBe("/repo/electron");
    expect(getMcpExecutablePath({ packaged: true, executablePath: "/opt/app", appImagePath: "/repo/a.AppImage" })).toBe("/opt/app");
  });
});
