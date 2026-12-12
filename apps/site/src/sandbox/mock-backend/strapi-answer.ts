/** The refresh cookie's change in an answer: set to a value, or cleared (null). */
export interface CookieChange {
  readonly value: string | null;
}

/** An answer of the mock before it becomes a `Response`. */
export interface Answer {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly cookie?: CookieChange;
}

export interface FieldError {
  readonly field: string;
  readonly message: string;
}

export const ok = (body: unknown, extra: Omit<Answer, "status" | "body"> = {}): Answer => ({
  status: 200,
  body,
  ...extra,
});

/** Strapi's error envelope. */
export const strapiError = (
  status: number,
  name: string,
  message: string,
  details: Readonly<Record<string, unknown>> = {},
): Answer => ({
  status,
  body: { data: null, error: { status, name, message, details } },
});

export const applicationError = (message: string): Answer =>
  strapiError(400, "ApplicationError", message);

/** users-permissions' validation failure: one message, or a count, and each field's error. */
export const validationError = (errors: readonly FieldError[]): Answer => {
  const message =
    errors.length > 1 ? `${String(errors.length)} errors occurred` : (errors[0]?.message ?? "");
  return strapiError(400, "ValidationError", message, {
    errors: errors.map((error) => ({
      path: [error.field],
      message: error.message,
      name: "ValidationError",
    })),
  });
};

export const forbidden = (): Answer => strapiError(403, "ForbiddenError", "Forbidden");

export const unauthorized = (): Answer =>
  strapiError(401, "UnauthorizedError", "Missing or invalid credentials");

export const notFound = (message = "Not Found"): Answer =>
  strapiError(404, "NotFoundError", message);

export const tooManyAttempts = (waitSeconds: number): Answer => ({
  ...strapiError(429, "RateLimitError", "Too Many Attempts."),
  headers: { "Retry-After": String(waitSeconds) },
});
