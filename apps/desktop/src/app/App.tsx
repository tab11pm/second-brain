import { useEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider, createBrowserRouter, createRoutesFromElements } from "react-router";
import { CoreProvider, type AppBoot } from "./core-context";
import { createQueryClient } from "./queries";
import { appRouteElements } from "./routes";
import { BackgroundSounds } from "./sounds/BackgroundSounds";
import { SoundsProvider } from "./sounds/context";
import { SoundEngine } from "./sounds/player";
import { createSoundScheduler } from "./sounds/scheduler";
import { SoundEvents } from "./sounds/SoundEvents";

export function App({ boot }: { boot: AppBoot }) {
  const [engine] = useState(() => new SoundEngine());
  const [sounds] = useState(() => createSoundScheduler(engine));
  const [queryClient] = useState(() => createQueryClient(sounds));
  const [router] = useState(() => createBrowserRouter(createRoutesFromElements(appRouteElements)));
  useEffect(() => engine.start(), [engine]);
  return (
    <SoundsProvider player={sounds}>
      <QueryClientProvider client={queryClient}>
        <CoreProvider boot={boot}>
          <SoundEvents />
          <BackgroundSounds />
          <RouterProvider router={router} />
        </CoreProvider>
      </QueryClientProvider>
    </SoundsProvider>
  );
}
