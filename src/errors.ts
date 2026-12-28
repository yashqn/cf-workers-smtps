import type { SmtpsErrorStage } from "./types.js";

/**
 * Typed error thrown when SMTPS validation, connection, authentication,
 * or delivery fails.
 */
export class SmtpsError extends Error {
  readonly stage: SmtpsErrorStage;
  readonly code: number | undefined;
  readonly response: string | undefined;

  constructor(
    message: string,
    options: {
      stage: SmtpsErrorStage;
      code?: number | undefined;
      response?: string | undefined;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SmtpsError";
    this.stage = options.stage;
    this.code = options.code;
    this.response = options.response;
  }
}
