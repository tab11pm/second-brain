import { config } from "zod";

// Without this, zod 4 probes new Function() on its first schema, which the CSP reports as script-src eval.
config({ jitless: true });
