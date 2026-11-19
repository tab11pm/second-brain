import type { Plugin } from "vite";

// Demo services are for the browser build only; an Electron bundle that pulls them in is a bug.
const DEMO = /\/apps\/desktop\/src\/demo\//;

export function noDemoModules(): Plugin {
  const reject = function (this: { error(message: string): never }, id: string) {
    if (DEMO.test(id.replaceAll("\\", "/"))) this.error(`demo module in the Electron bundle: ${id}`);
    return null;
  };
  return { name: "sb-no-demo-modules", resolveId: reject, load: reject };
}
