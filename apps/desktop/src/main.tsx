import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { Agentation } from "agentation";
import "@second-brain/ui/styles.css";
import { App } from "./app/App";
import { ru } from "./app/i18n/ru";
import { bootDemo } from "./demo/boot";

const root = createRoot(document.getElementById("root")!);

function page(content: ReactNode) {
  root.render(
    <StrictMode>
      <main className="p-6">{content}</main>
    </StrictMode>,
  );
}

page(<p role="status">{ru["boot.loading"]}</p>);
void bootDemo().then(
  (boot) => {
    if (boot.status === "ready") {
      root.render(
        <StrictMode>
          <App boot={{ core: boot.core, simulator: boot.simulator, uiPlugins: boot.uiPlugins, mcp: boot.mcp, shell: null }} />
          {/* Dev-only UI annotation toolbar; hidden from Playwright so e2e sees the real app. */}
          {import.meta.env.DEV && !navigator.webdriver && (
            <Agentation endpoint="http://localhost:4747" />
          )}
        </StrictMode>,
      );
    } else {
      page(
        <>
          <h1>{ru["locked.title"]}</h1>
          <p>{ru["locked.body"]}</p>
        </>,
      );
    }
  },
  () => page(<h1>{ru["boot.failed"]}</h1>),
);
