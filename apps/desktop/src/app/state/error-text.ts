import { SbError } from "@second-brain/plugin-sdk";
import { ru } from "../i18n/ru";

// Shows a core error by its code. Unknown errors get the generic text, never their raw message.
export function errorText(e: unknown): string {
  const code = e instanceof SbError ? e.code : "generic";
  return ru[`error.${code}`] ?? ru["error.generic"]!;
}
