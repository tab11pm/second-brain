import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { SbBridge } from "@second-brain/core-host/bridge";
import "@second-brain/ui/styles.css";
import { App } from "./app/App";
import { createChannelCore } from "./app/channel-core";

// Set by the preload; the page has no other route to the core or the shell.
declare global {
  interface Window {
    sb: SbBridge;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      boot={{
        core: createChannelCore(window.sb.core),
        simulator: null,
        uiPlugins: [],
        mcp: null,
        shell: window.sb,
      }}
    />
  </StrictMode>,
);
