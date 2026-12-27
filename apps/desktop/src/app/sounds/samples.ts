import type { SampleName } from "./voices";

// `no-inline`: Vite would inline the small files (under 4 KB) as data: URLs, and the CSP allows fetch only from self.
// The URLs are absolute (/assets/...), so they resolve on nested routes too.
import uiTap from "./samples/ui_tap.wav?url&no-inline";
import uiRise from "./samples/ui_rise.wav?url&no-inline";
import uiEmber from "./samples/ui_ember.wav?url&no-inline";
import uiGulp from "./samples/ui_gulp.wav?url&no-inline";
import exitGlass from "./samples/exit_glass.wav?url&no-inline";
import capsuleClose from "./samples/capsule_close.wav?url&no-inline";

export const SAMPLE_URLS: Record<SampleName, string> = {
  ui_tap: uiTap,
  ui_rise: uiRise,
  ui_ember: uiEmber,
  ui_gulp: uiGulp,
  exit_glass: exitGlass,
  capsule_close: capsuleClose,
};
