export interface SerializedError {
  code: string;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export class SbError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(e: SerializedError) {
    super(e.message);
    this.name = "SbError";
    this.code = e.code;
    this.retryable = e.retryable;
    this.details = e.details;
  }

  toJSON(): SerializedError {
    const out: SerializedError = { code: this.code, message: this.message, retryable: this.retryable };
    if (this.details !== undefined) out.details = this.details;
    return out;
  }
}

// Unknown errors never leak their message to the UI or plugins.
export function toSerializedError(e: unknown): SerializedError {
  if (e instanceof SbError) return e.toJSON();
  if (e instanceof Error && e.name === "SbError") {
    const code = Object.getOwnPropertyDescriptor(e, "code")?.value;
    const retryable = Object.getOwnPropertyDescriptor(e, "retryable")?.value;
    const message = Object.getOwnPropertyDescriptor(e, "message")?.value;
    const details = Object.getOwnPropertyDescriptor(e, "details")?.value;
    if (typeof code === "string" && /^[a-zA-Z0-9_.-]+$/.test(code) && typeof message === "string" && typeof retryable === "boolean") {
      const out: SerializedError = { code, message, retryable };
      if (typeof details === "object" && details !== null && !Array.isArray(details)) out.details = details as Record<string, unknown>;
      return out;
    }
  }
  return { code: "internal", message: "Внутренняя ошибка", retryable: false };
}
