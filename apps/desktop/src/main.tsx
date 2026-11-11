import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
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
          <App boot={boot} />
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
