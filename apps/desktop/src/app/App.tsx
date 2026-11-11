import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createBrowserRouter, createRoutesFromElements } from "react-router";
import { CoreProvider, type ReadyBoot } from "./core-context";
import { createQueryClient } from "./queries";
import { appRouteElements } from "./routes";

export function App({ boot }: { boot: ReadyBoot }) {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(createRoutesFromElements(appRouteElements)));
  return (
    <QueryClientProvider client={queryClient}>
      <CoreProvider boot={boot}>
        <RouterProvider router={router} />
      </CoreProvider>
    </QueryClientProvider>
  );
}
