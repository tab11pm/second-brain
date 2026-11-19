import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createBrowserRouter, createRoutesFromElements } from "react-router";
import { HostStopped } from "./layout/HostStopped";
import { CoreProvider, type AppBoot } from "./core-context";
import { createQueryClient } from "./queries";
import { appRouteElements } from "./routes";

export function App({ boot }: { boot: AppBoot }) {
  const [queryClient] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(createRoutesFromElements(appRouteElements)));
  return (
    <QueryClientProvider client={queryClient}>
      <CoreProvider boot={boot}>
        <HostStopped />
        <RouterProvider router={router} />
      </CoreProvider>
    </QueryClientProvider>
  );
}
