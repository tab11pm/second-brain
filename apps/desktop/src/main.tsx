import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@second-brain/ui/styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <h1>Second Brain — демо</h1>
  </StrictMode>,
);
